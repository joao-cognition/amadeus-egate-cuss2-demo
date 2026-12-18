import {
  ApplicationStateCodes as State, PlatformDirectives as Directive, MessageCodes,
  DataStatus, DataRecordEncodingEnum as Encoding, type PlatformData,
  CUSS2IlluminationdomainIlluminationDataLightColorNameEnum as Color,
} from 'cuss2-typescript-models';
import type { GateConfig } from '../../shared/data';
import type { Telemetry } from '../../shared/telemetry';
import type { DeviceName } from '../../platform/hardware';
import type { GateEvents, GateLane } from '../lane';
import { Cuss2Client } from './client';
import { discover } from './discovery';

const colors = { green: Color.GREEN, amber: Color.AMBER, red: Color.RED, off: Color.OFF };

export function cuss2Lane(gate: GateConfig, telemetry: Telemetry): GateLane {
  let events: GateEvents;
  let ids = new Map<DeviceName, number>();
  let active = false;
  const client = new Cuss2Client(process.env.CUSS2_DEVICE_ID || gate.deviceId, receive, reason => {
    active = false;
    events.offline(reason);
  });

  function receive(frame: PlatformData) {
    const { componentID, messageCode, currentApplicationState } = frame.meta;
    if (currentApplicationState?.applicationStateCode !== State.ACTIVE) {
      if (active) client.fail('CUSS 2 application no longer active');
      return;
    }
    if (!active && frame.payload?.applicationActivation) {
      active = true;
      void client.request(Directive.PeripheralsUserpresentEnable, ids.get('presence'))
        .then(() => events.ready()).catch(error => client.fail(error.message));
      return;
    }
    if (!active || typeof componentID !== 'number') return;
    if (messageCode !== MessageCodes.DATAPRESENT) {
      if (componentID === ids.get('scanner') && messageCode !== MessageCodes.OK) {
        events.scannerError(messageCode === MessageCodes.TIMEOUT || messageCode === MessageCodes.MEDIAABSENT
          ? messageCode : 'READ_ERROR');
      }
      return;
    }
    const records = frame.payload?.dataRecords ?? [];
    const record = records.find(r => (!r.dataStatus || r.dataStatus === DataStatus.OK) && r.data);
    if (!record?.data) {
      if (componentID === ids.get('scanner')) events.scannerError('READ_ERROR');
      return;
    }
    const text = record.encoding === Encoding.BASE64 ? Buffer.from(record.data, 'base64').toString('utf8') : record.data;
    if (componentID === ids.get('scanner')) events.barcode(text);
    else if (componentID === ids.get('docreader')) events.passport(text);
    else if (componentID === ids.get('camera')) events.camera(record.data);
    else if (componentID === ids.get('presence')) {
      const { count } = JSON.parse(text);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid presence count');
      events.presence(count);
    }
  }

  return {
    platform: 'cuss2',
    sdk: 'CUSS 2 TypeScript models 1.0.6',
    async start(handlers) {
      events = handlers;
      await client.connect();
      const environment = await client.request(Directive.PlatformEnvironment);
      await client.state(State.INITIALIZE);
      const components = await client.request(Directive.PlatformComponents);
      ids = discover(components.payload?.componentList ?? [], gate);
      telemetry.emit('gate.log', {
        level: 'info', msg: 'CUSS 2 components discovered',
        model: environment.payload?.environmentLevel?.deviceModelName,
        components: Object.fromEntries(ids),
        requireFace: gate.requireFace, requirePassport: gate.requirePassport,
      });
      await client.state(State.UNAVAILABLE);
      await client.state(State.AVAILABLE);
    },
    enable(reader, enabled) {
      const id = ids.get(reader);
      if (id === undefined) return;
      const directive = enabled ? Directive.PeripheralsUserpresentEnable : Directive.PeripheralsUserpresentDisable;
      void client.request(directive, id).catch(error => client.fail(error.message));
    },
    light(color, blink) {
      void client.request(Directive.PeripheralsSend, ids.get('light'), {
        illuminationData: {
          duration: 0,
          lightColor: { name: colors[color] },
          blinkRate: blink ? { durationOn: 500, durationOff: 500 } : undefined,
        },
      }).catch(error => client.fail(error.message));
    },
    door(name, cmd, complete) {
      const id = ids.get(name === 'entry' ? 'entryDoor' : 'exitDoor');
      void client.request(Directive.PeripheralsSend, id, {
        dataRecords: [{ data: cmd, dataStatus: DataStatus.OK, encoding: Encoding.TEXT, dsTypes: [] }],
      }).then(reply => {
        if (!active) return;
        const code = reply.meta.messageCode;
        const state = reply.payload?.dataRecords?.[0]?.data;
        if (code === MessageCodes.HARDWAREERROR || state === 'JAMMED') complete('JAMMED');
        else if (code === MessageCodes.OUTOFSEQUENCE) complete('BUSY');
        else if (code === MessageCodes.OK && state === (cmd === 'OPEN' ? 'OPEN' : 'CLOSED')) complete('OK');
        else client.fail('CUSS 2 door movement unconfirmed');
      }).catch(error => client.fail(error.message));
    },
    stop() {
      active = false;
      client.close();
    },
  };
}
