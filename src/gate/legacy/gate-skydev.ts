/*
 * E-Gate lane controller v3.2 (SkyDev SD-400 build).
 *
 * Owns the lane: boarding pass -> flight checks -> entry door -> passport -> face -> exit door.
 * Device access goes straight through the SkyDev SDK (global handle, polled callbacks).
 */
import * as SD from '../../vendor/skydev-sdk/skydev.js';
import { decodeBoardingPass, type BoardingPass } from '../domain/boarding-pass';
import { parseTd3 } from '../domain/mrz';
import { BoardedRegistry, checkFace, checkFlight, checkNotBoarded, checkPassport, REASON_TEXT, type RejectReason } from '../domain/rules';
import { loadFlights, loadGateConfig } from '../../shared/data';
import { now } from '../../shared/clock';
import type { Telemetry } from '../../shared/telemetry';

var CFG = loadGateConfig();
var FLIGHTS = loadFlights();
var T: Telemetry;

var g_state = 'STARTING';
var g_txn = 0;
var g_bp: BoardingPass | null = null;
var g_mrz: any = null;
var g_pir = 0;
var g_waiting: string | null = null;
var g_timer: any = null;
var g_poll: any = null;
var g_led = -1;
var g_boarded = new BoardedRegistry();
var g_txnStart = 0;
var g_held: string | null = null;
var g_heldOcr: string | null = null;

function led(mask: number) {
  if (mask === g_led) return;
  g_led = mask;
  SD.SkyDev_SetLed(mask);
  var color = mask & SD.LED_RED ? 'red' : mask & SD.LED_AMBER ? 'amber' : mask & SD.LED_GREEN ? 'green' : 'off';
  T.emit('gate.light', { color: color, blink: (mask & SD.LED_BLINK) !== 0 });
}

function setState(s: string, extra?: any) {
  g_state = s;
  T.emit('gate.state', Object.assign({ state: s, platform: 'skydev', sdk: 'SkyDev SDK v1.9.3', gateId: CFG.gateId }, extra || {}));
}

function step(name: string, status: string, detail?: string) {
  T.emit('gate.step', { txn: g_txn, step: name, status: status, detail: detail || '' });
}

function clearTimer() {
  if (g_timer) clearTimeout(g_timer);
  g_timer = null;
}

function door(which: number, cmd: number, cb: (rc: number) => void) {
  var name = which === SD.DOOR_ENTRY ? 'entry' : 'exit';
  T.emit('gate.door', { door: name, cmd: cmd === SD.DOOR_CMD_OPEN ? 'OPEN' : 'CLOSE' });
  SD.SkyDev_DoorCmd(which, cmd, function (rc) {
    if (rc !== SD.SKYDEV_OK) T.emit('gate.log', { level: 'error', msg: 'door ' + name + ' rc=' + rc });
    cb(rc);
  });
}

function goReady() {
  clearTimer();
  g_bp = null;
  g_mrz = null;
  g_waiting = null;
  g_held = null;
  g_heldOcr = null;
  setState('READY');
  led(SD.LED_GREEN);
  SD.SkyDev_OcrEnable(0);
  SD.SkyDev_CamEnable(0);
  SD.SkyDev_BcrEnable(1);
}

function passengerInfo() {
  return g_bp ? { name: g_bp.passengerName, flight: g_bp.flight, seat: g_bp.seat, date: g_bp.flightDate } : null;
}

function reject(reason: RejectReason, detail: string, inside: boolean) {
  clearTimer();
  g_waiting = null;
  T.emit('gate.decision', { txn: g_txn, result: 'REJECT', reason: reason, reasonText: REASON_TEXT[reason], detail: detail, passenger: passengerInfo(), stage: inside ? 'mantrap' : 'entry', ms: Date.now() - g_txnStart });
  led(SD.LED_RED);
  if (!inside) {
    g_timer = setTimeout(function () {
      T.emit('gate.txn.end', { txn: g_txn, outcome: 'REJECTED' });
      goReady();
    }, CFG.timings.rejectDisplayMs);
    return;
  }
  SD.SkyDev_OcrEnable(0);
  SD.SkyDev_CamEnable(0);
  door(SD.DOOR_ENTRY, SD.DOOR_CMD_OPEN, function (rc) {
    if (rc === SD.SKYDEV_E_JAM) return outOfService('DOOR_JAM', 'Entry door jammed');
    g_waiting = 'RETURN';
    if (g_pir === 0) onPirCount(0);
  });
}

function outOfService(kind: string, detail: string) {
  clearTimer();
  setState('OUT_OF_SERVICE', { reason: kind });
  T.emit('gate.alarm', { kind: kind, active: true, detail: detail });
  led(SD.LED_RED);
  SD.SkyDev_BcrEnable(0);
  SD.SkyDev_OcrEnable(0);
  SD.SkyDev_CamEnable(0);
  // fail-safe: release anyone in the mantrap back through the entry door
  door(SD.DOOR_ENTRY, SD.DOOR_CMD_OPEN, function () {
    g_waiting = 'RETURN_OOS';
    if (g_pir === 0) onPirCount(0);
  });
}

function onBarcode(dev: number, hex: string) {
  if (g_state !== 'READY') return;
  SD.SkyDev_BcrEnable(0);
  var raw = SD.SkyDev_BcrStrip(hex);
  g_txn++;
  g_txnStart = Date.now();
  setState('PROCESSING');
  led(SD.LED_AMBER);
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
  door(SD.DOOR_ENTRY, SD.DOOR_CMD_OPEN, function (rc) {
    if (rc === SD.SKYDEV_E_JAM) return outOfService('DOOR_JAM', 'Entry door jammed');
    g_waiting = 'ENTER';
    clearTimer();
    g_timer = setTimeout(function () {
      if (g_waiting !== 'ENTER') return;
      g_waiting = null;
      T.emit('gate.notice', { code: 'NO_ENTRY', message: 'Passenger did not enter' });
      door(SD.DOOR_ENTRY, SD.DOOR_CMD_CLOSE, function () { goReady(); });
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
  SD.SkyDev_OcrEnable(1);
  clearTimer();
  g_timer = setTimeout(function () {
    if (g_waiting !== 'PASSPORT') return;
    step('passport', 'fail', 'No passport presented');
    reject('PASSPORT_NOT_PRESENTED', 'No passport presented within ' + CFG.timings.passportWaitMs + ' ms', true);
  }, CFG.timings.passportWaitMs);
}

function onOcr(dev: number, hex: string) {
  if ((g_waiting === 'TAILGATE' || g_waiting === 'TAILGATE_CLEARING') && g_held === 'PASSPORT') {
    // checks resume once the lane holds one person again; keep the read until then
    SD.SkyDev_OcrEnable(0);
    g_heldOcr = hex;
    return;
  }
  if (g_waiting !== 'PASSPORT') return;
  SD.SkyDev_OcrEnable(0);
  clearTimer();
  var text = SD.SkyDev_HexToStr(hex).replace(/\r/g, '\n');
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
  SD.SkyDev_CamEnable(1);
  clearTimer();
  g_timer = setTimeout(function () {
    if (g_waiting !== 'FACE') return;
    step('face', 'fail', 'No capture');
    reject('FACE_NOT_CAPTURED', 'No live capture', true);
  }, CFG.timings.faceWaitMs);
}

function onCamera(dev: number, hex: string) {
  if (g_waiting !== 'FACE') return;
  SD.SkyDev_CamEnable(0);
  clearTimer();
  var fc = checkFace(SD.SkyDev_HexToStr(hex), g_mrz, CFG.faceMatchThreshold);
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
  openExit();
}

function openExit() {
  g_waiting = 'EXIT_OPENING';
  if (g_pir >= 2) return tailgate();
  led(SD.LED_GREEN | SD.LED_BLINK);
  step('doors', 'active', 'Exit door opening');
  door(SD.DOOR_EXIT, SD.DOOR_CMD_OPEN, function (rc) {
    if (rc === SD.SKYDEV_E_JAM) {
      step('doors', 'fail', 'Exit door jammed');
      return outOfService('DOOR_JAM', 'Exit door jammed');
    }
    if (g_waiting !== 'EXIT_OPENING') return;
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
  door(SD.DOOR_EXIT, SD.DOOR_CMD_CLOSE, function () {
    step('doors', 'ok', 'Passenger through');
    T.emit('gate.txn.end', { txn: g_txn, outcome: 'BOARDED' });
    goReady();
  });
}

// Raised when the mantrap counts a second person during a transaction: hold the exit,
// open the entry so the unscanned follower can step back, and pause the checks.
function tailgate() {
  var exitMoving = g_waiting === 'EXIT' || g_waiting === 'EXIT_OPENING';
  g_held = g_waiting;
  g_waiting = 'TAILGATE';
  clearTimer();
  if (g_held !== 'PASSPORT') SD.SkyDev_OcrEnable(0);
  SD.SkyDev_CamEnable(0);
  setState('ALARM', { reason: 'TAILGATING' });
  T.emit('gate.alarm', { kind: 'TAILGATING', active: true, detail: 'One passenger at a time - please step back' });
  led(SD.LED_RED | SD.LED_BLINK);
  if (exitMoving) door(SD.DOOR_EXIT, SD.DOOR_CMD_CLOSE, function () {});
  door(SD.DOOR_ENTRY, SD.DOOR_CMD_OPEN, function (rc) {
    if (rc === SD.SKYDEV_E_JAM) return outOfService('DOOR_JAM', 'Entry door jammed');
    if (g_waiting === 'TAILGATE' && g_pir <= 1) onPirCount(g_pir);
  });
}

function clearTailgate() {
  g_waiting = 'TAILGATE_CLEARING';
  door(SD.DOOR_ENTRY, SD.DOOR_CMD_CLOSE, function (rc) {
    if (g_waiting !== 'TAILGATE_CLEARING') return;
    if (rc === SD.SKYDEV_E_JAM) return outOfService('DOOR_JAM', 'Entry door jammed');
    if (g_pir >= 2) {
      // someone came back in while the entry was closing
      g_waiting = 'TAILGATE';
      return door(SD.DOOR_ENTRY, SD.DOOR_CMD_OPEN, function () {
        if (g_waiting === 'TAILGATE' && g_pir <= 1) onPirCount(g_pir);
      });
    }
    var held = g_held;
    var ocr = g_heldOcr;
    g_held = null;
    g_heldOcr = null;
    T.emit('gate.alarm', { kind: 'TAILGATING', active: false });
    if (g_pir === 0) {
      // the traveller left with the follower: nobody to board
      T.emit('gate.txn.end', { txn: g_txn, outcome: 'ABANDONED' });
      return goReady();
    }
    setState('PROCESSING');
    led(SD.LED_AMBER);
    if (held === 'EXIT' || held === 'EXIT_OPENING') return openExit();
    if (held === 'FACE') return askFace();
    if (ocr) {
      g_waiting = 'PASSPORT';
      return onOcr(0, ocr);
    }
    askPassport();
  });
}

function onPirCount(count: number) {
  var inTxn = g_state === 'PROCESSING' && (g_waiting === 'ENTRY_CLOSING' || g_waiting === 'PASSPORT' || g_waiting === 'FACE' || g_waiting === 'EXIT_OPENING' || g_waiting === 'EXIT');
  if (inTxn && count >= 2) {
    tailgate();
  } else if (g_waiting === 'TAILGATE' && count <= 1) {
    clearTailgate();
  } else if (g_waiting === 'ENTER' && count >= 1) {
    g_waiting = 'ENTRY_CLOSING';
    clearTimer();
    if (count >= 2) return tailgate();
    door(SD.DOOR_ENTRY, SD.DOOR_CMD_CLOSE, function () {
      if (g_waiting === 'ENTRY_CLOSING') askPassport();
    });
  } else if (g_waiting === 'EXIT' && count === 0) {
    setTimeout(closeExit, 600);
    g_waiting = 'EXIT_CLOSING';
  } else if (g_waiting === 'RETURN' && count === 0) {
    g_waiting = null;
    door(SD.DOOR_ENTRY, SD.DOOR_CMD_CLOSE, function () {
      T.emit('gate.txn.end', { txn: g_txn, outcome: 'REJECTED' });
      goReady();
    });
  } else if (g_waiting === 'RETURN_OOS' && count === 0) {
    g_waiting = null;
    door(SD.DOOR_ENTRY, SD.DOOR_CMD_CLOSE, function () {
      T.emit('gate.txn.end', { txn: g_txn, outcome: 'OUT_OF_SERVICE' });
    });
  }
}

function onPir(dev: number, hex: string) {
  g_pir = parseInt(hex, 16);
  T.emit('gate.presence', { count: g_pir });
  onPirCount(g_pir);
}

function onBcrError(dev: number, hex: string) {
  if (g_state !== 'READY') return;
  var code = parseInt(hex, 16);
  var n = code === SD.BCR_ERR_TIMEOUT ? 'TIMEOUT' : code === SD.BCR_ERR_NOREAD ? 'MEDIA_ABSENT' : 'READ_ERROR';
  T.emit('gate.notice', { code: n, message: n === 'TIMEOUT' ? 'Scan timed out, please try again' : 'Boarding pass not detected, please present it again' });
  led(SD.LED_AMBER | SD.LED_BLINK);
  setTimeout(function () { if (g_state === 'READY') { g_led = -1; led(SD.LED_GREEN); } }, 1500);
}

function onDoorState(dev: number, hex: string) {
  var st = parseInt(hex, 16);
  if (st === SD.DOOR_ST_JAM && g_state !== 'OUT_OF_SERVICE') T.emit('gate.log', { level: 'warn', msg: 'door ' + dev + ' reports JAM' });
}

function onLink() {
  if (g_state === 'OFFLINE') return;
  clearInterval(g_poll);
  setState('OFFLINE', { error: 'SkyDev agent link lost' });
  setTimeout(function () { start(T); }, 2000);
}

export function start(telemetry: Telemetry) {
  T = telemetry;
  setState('STARTING');
  var agent = process.env.SKYDEV_AGENT || '127.0.0.1:7701';
  SD.SkyDev_RegisterCallback(SD.EVT_BCR_DATA, onBarcode);
  SD.SkyDev_RegisterCallback(SD.EVT_BCR_ERR, onBcrError);
  SD.SkyDev_RegisterCallback(SD.EVT_OCR_DATA, onOcr);
  SD.SkyDev_RegisterCallback(SD.EVT_CAM_FRAME, onCamera);
  SD.SkyDev_RegisterCallback(SD.EVT_PIR_COUNT, onPir);
  SD.SkyDev_RegisterCallback(SD.EVT_DOOR_STATE, onDoorState);
  SD.SkyDev_RegisterCallback(SD.EVT_LINK, onLink);
  SD.SkyDev_Init(agent, 'EGATE-' + CFG.gateId, function (rc, banner) {
    if (rc !== SD.SKYDEV_OK) {
      setState('OFFLINE', { error: 'SkyDev init failed rc=' + rc });
      return;
    }
    T.emit('gate.log', { level: 'info', msg: 'SkyDev agent ' + banner });
    SD.SkyDev_PirEnable(1);
    g_led = -1;
    clearInterval(g_poll);
    g_poll = setInterval(SD.SkyDev_Poll, 40);
    goReady();
  });
}

export function stop() {
  clearInterval(g_poll);
  clearTimer();
  SD.SkyDev_Shutdown();
}
