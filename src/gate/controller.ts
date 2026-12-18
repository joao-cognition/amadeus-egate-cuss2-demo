import type { DoorName, LightColor } from '../shared/events';
import type { DoorResult } from '../platform/hardware';
import type { GateLane } from './lane';
import { decodeBoardingPass, type BoardingPass } from './domain/boarding-pass';
import { parseTd3 } from './domain/mrz';
import { BoardedRegistry, checkFace, checkFlight, checkNotBoarded, checkPassport, REASON_TEXT, type RejectReason } from './domain/rules';
import { loadFlights, loadGateConfig } from '../shared/data';
import { now } from '../shared/clock';
import type { Telemetry } from '../shared/telemetry';

var CFG = loadGateConfig();
var FLIGHTS = loadFlights();
var T: Telemetry;

var g_state = 'STARTING';
var g_txn = 0;
var g_bp: BoardingPass | null = null;
var g_mrz: ReturnType<typeof parseTd3> | null = null;
var g_pir = 0;
var g_waiting: string | null = null;
var g_timer: any = null;
var g_led: string | undefined;
var g_boarded = new BoardedRegistry();
var g_txnStart = 0;

function led(color: LightColor, blink = false) {
  const key = color + blink;
  if (key === g_led) return;
  g_led = key;
  lane.light(color, blink);
  T.emit('gate.light', { color, blink });
}

function setState(s: string, extra?: any) {
  g_state = s;
  T.emit('gate.state', Object.assign({ state: s, platform: lane.platform, sdk: lane.sdk, gateId: CFG.gateId }, extra || {}));
}

function step(name: string, status: string, detail?: string) {
  T.emit('gate.step', { txn: g_txn, step: name, status: status, detail: detail || '' });
}

function clearTimer() {
  if (g_timer) clearTimeout(g_timer);
  g_timer = null;
}

function door(name: DoorName, cmd: 'OPEN' | 'CLOSE', cb: (result: DoorResult) => void) {
  T.emit('gate.door', { door: name, cmd });
  lane.door(name, cmd, (result) => {
    if (result !== 'OK') {
      T.emit('gate.log', { level: 'error', msg: 'door ' + name + ' ' + result });
      if (g_state === 'OUT_OF_SERVICE') return;
      if (result === 'BUSY') return outOfService('DOOR_BUSY', name + ' door busy');
      if (cmd === 'CLOSE') return outOfService('DOOR_JAM', name + ' door jammed');
    }
    cb(result);
  });
}

function goReady() {
  clearTimer();
  g_bp = null;
  g_mrz = null;
  g_waiting = null;
  setState('READY');
  led('green');
  lane.enable('docreader', false);
  lane.enable('camera', false);
  lane.enable('scanner', true);
}

function passengerInfo() {
  return g_bp ? { name: g_bp.passengerName, flight: g_bp.flight, seat: g_bp.seat, date: g_bp.flightDate } : null;
}

function reject(reason: RejectReason, detail: string, inside: boolean) {
  clearTimer();
  T.emit('gate.decision', { txn: g_txn, result: 'REJECT', reason: reason, reasonText: REASON_TEXT[reason], detail: detail, passenger: passengerInfo(), stage: inside ? 'mantrap' : 'entry', ms: Date.now() - g_txnStart });
  led('red');
  if (!inside) {
    g_timer = setTimeout(function () {
      T.emit('gate.txn.end', { txn: g_txn, outcome: 'REJECTED' });
      goReady();
    }, CFG.timings.rejectDisplayMs);
    return;
  }
  lane.enable('docreader', false);
  lane.enable('camera', false);
  door('entry', 'OPEN', function (rc) {
    if (rc === 'JAMMED') return outOfService('DOOR_JAM', 'Entry door jammed');
    g_waiting = 'RETURN';
    if (g_pir === 0) onPirCount(0);
  });
}

function outOfService(kind: string, detail: string) {
  clearTimer();
  setState('OUT_OF_SERVICE', { reason: kind });
  T.emit('gate.alarm', { kind: kind, active: true, detail: detail });
  led('red');
  lane.enable('scanner', false);
  lane.enable('docreader', false);
  lane.enable('camera', false);
  // fail-safe: release anyone in the mantrap back through the entry door
  door('entry', 'OPEN', function () {
    g_waiting = 'RETURN_OOS';
    if (g_pir === 0) onPirCount(0);
  });
}

function onBarcode(raw: string) {
  if (g_state !== 'READY') return;
  lane.enable('scanner', false);
  g_txn++;
  g_txnStart = Date.now();
  setState('PROCESSING');
  led('amber');
  T.emit('gate.txn.start', { txn: g_txn, raw: raw });
  step('bcbp', 'active');
  try {
    g_bp = decodeBoardingPass(raw, now().getUTCFullYear());
  } catch (e: any) {
    step('bcbp', 'fail', e.message);
    return reject('BCBP_INVALID', e.message, false);
  }
  step('bcbp', 'ok', g_bp.passengerName + ' ' + g_bp.flight + ' seat ' + g_bp.seat);
  step('flight', 'active');
  var fc = checkFlight(g_bp, CFG, FLIGHTS, now());
  if (!fc.ok) {
    step('flight', 'fail', fc.detail);
    return reject(fc.reason!, fc.detail, false);
  }
  step('flight', 'ok', fc.detail);
  step('boarded', 'active');
  var bc = checkNotBoarded(g_bp, g_boarded);
  if (!bc.ok) {
    step('boarded', 'fail', bc.detail);
    return reject(bc.reason!, bc.detail, false);
  }
  step('boarded', 'ok', bc.detail);
  door('entry', 'OPEN', function (rc) {
    if (rc === 'JAMMED') return outOfService('DOOR_JAM', 'Entry door jammed');
    g_waiting = 'ENTER';
    clearTimer();
    g_timer = setTimeout(function () {
      if (g_waiting !== 'ENTER') return;
      g_waiting = null;
      T.emit('gate.notice', { code: 'NO_ENTRY', message: 'Passenger did not enter' });
      door('entry', 'CLOSE', function () { goReady(); });
    }, CFG.timings.mantrapEntryWaitMs);
  });
}

function askPassport() {
  if (!CFG.requirePassport) {
    step('passport', 'skip', 'Passport check disabled for this gate');
    return askFace();
  }
  step('passport', 'active');
  g_waiting = 'PASSPORT';
  lane.enable('docreader', true);
  clearTimer();
  g_timer = setTimeout(function () {
    if (g_waiting !== 'PASSPORT') return;
    step('passport', 'fail', 'No passport presented');
    reject('PASSPORT_NOT_PRESENTED', 'No passport presented within ' + CFG.timings.passportWaitMs + ' ms', true);
  }, CFG.timings.passportWaitMs);
}

function onOcr(data: string) {
  if (g_waiting !== 'PASSPORT') return;
  lane.enable('docreader', false);
  clearTimer();
  var text = data.replace(/\r/g, '\n');
  g_mrz = parseTd3(text, now().getUTCFullYear());
  var pc = checkPassport(g_mrz, g_bp!, now());
  if (!pc.ok) {
    step('passport', 'fail', pc.detail);
    return reject(pc.reason!, pc.detail, true);
  }
  step('passport', 'ok', pc.detail);
  askFace();
}

function askFace() {
  if (!CFG.requireFace || !g_mrz) {
    step('face', 'skip', 'Face match not required');
    return accept();
  }
  step('face', 'active');
  g_waiting = 'FACE';
  lane.enable('camera', true);
  clearTimer();
  g_timer = setTimeout(function () {
    if (g_waiting !== 'FACE') return;
    step('face', 'fail', 'No capture');
    reject('FACE_NOT_CAPTURED', 'No live capture', true);
  }, CFG.timings.faceWaitMs);
}

function onCamera(data: string) {
  if (g_waiting !== 'FACE') return;
  lane.enable('camera', false);
  clearTimer();
  var fc = checkFace(data, g_mrz!, CFG.faceMatchThreshold);
  if (!fc.ok) {
    step('face', 'fail', fc.detail);
    return reject(fc.reason!, fc.detail, true);
  }
  step('face', 'ok', fc.detail);
  accept();
}

function accept() {
  g_waiting = null;
  g_boarded.add(g_bp!);
  T.emit('gate.decision', { txn: g_txn, result: 'ACCEPT', passenger: passengerInfo(), stage: 'mantrap', ms: Date.now() - g_txnStart });
  led('green', true);
  step('doors', 'active', 'Exit door opening');
  door('exit', 'OPEN', function (rc) {
    if (rc === 'JAMMED') {
      step('doors', 'fail', 'Exit door jammed');
      return outOfService('DOOR_JAM', 'Exit door jammed');
    }
    g_waiting = 'EXIT';
    clearTimer();
    g_timer = setTimeout(function () {
      if (g_waiting === 'EXIT') closeExit();
    }, CFG.timings.exitClearWaitMs);
    if (g_pir === 0) onPirCount(0);
  });
}

function closeExit() {
  g_waiting = null;
  clearTimer();
  door('exit', 'CLOSE', function () {
    step('doors', 'ok', 'Passenger through');
    T.emit('gate.txn.end', { txn: g_txn, outcome: 'BOARDED' });
    goReady();
  });
}

function onPirCount(count: number) {
  if (g_waiting === 'ENTER' && count >= 1) {
    g_waiting = null;
    clearTimer();
    door('entry', 'CLOSE', function () { askPassport(); });
  } else if (g_waiting === 'EXIT' && count === 0) {
    clearTimer();
    g_timer = setTimeout(closeExit, 600);
    g_waiting = 'EXIT_CLOSING';
  } else if (g_waiting === 'RETURN' && count === 0) {
    g_waiting = null;
    door('entry', 'CLOSE', function () {
      T.emit('gate.txn.end', { txn: g_txn, outcome: 'REJECTED' });
      goReady();
    });
  } else if (g_waiting === 'RETURN_OOS' && count === 0) {
    g_waiting = null;
    door('entry', 'CLOSE', function () {
      T.emit('gate.txn.end', { txn: g_txn, outcome: 'OUT_OF_SERVICE' });
    });
  }
}

function onPir(count: number) {
  g_pir = count;
  T.emit('gate.presence', { count: g_pir });
  onPirCount(g_pir);
}

function onBcrError(n: string) {
  if (g_state !== 'READY') return;
  T.emit('gate.notice', { code: n, message: n === 'TIMEOUT' ? 'Scan timed out, please try again' : 'Boarding pass not detected, please present it again' });
  led('amber', true);
  setTimeout(function () { if (g_state === 'READY') { g_led = undefined; led('green'); } }, 1500);
}

let lane: GateLane;

export async function start(telemetry: Telemetry, devices: GateLane) {
  T = telemetry;
  lane = devices;
  setState('STARTING');
  await lane.start({
    barcode: onBarcode,
    scannerError: onBcrError,
    passport: onOcr,
    camera: onCamera,
    presence: onPir,
    ready() {
      g_led = undefined;
      goReady();
    },
    offline(error) {
      clearTimer();
      g_waiting = null;
      setState('OFFLINE', { error });
    },
  });
}

export function stop() {
  clearTimer();
  lane.stop();
}
