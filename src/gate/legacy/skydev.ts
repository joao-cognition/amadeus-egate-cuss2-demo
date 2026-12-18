import * as SD from '../../vendor/skydev-sdk/skydev.js';
import type { Telemetry } from '../../shared/telemetry';
import type { GateLane } from '../lane';

const readers = { scanner: SD.SkyDev_BcrEnable, docreader: SD.SkyDev_OcrEnable, camera: SD.SkyDev_CamEnable };
const colors = { green: SD.LED_GREEN, amber: SD.LED_AMBER, red: SD.LED_RED, off: SD.LED_OFF };

export function skydevLane(gateId: string, telemetry: Telemetry): GateLane {
  let poll: NodeJS.Timeout | undefined;
  let retry: NodeJS.Timeout | undefined;
  let stopped = false;
  return {
    platform: 'skydev',
    sdk: 'SkyDev SDK v1.9.3',
    start(events) {
      const agent = process.env.SKYDEV_AGENT || '127.0.0.1:7701';
      SD.SkyDev_RegisterCallback(SD.EVT_BCR_DATA, (_, hex) => events.barcode(SD.SkyDev_BcrStrip(hex)));
      SD.SkyDev_RegisterCallback(SD.EVT_BCR_ERR, (_, hex) => {
        const code = parseInt(hex, 16);
        const error = code === SD.BCR_ERR_TIMEOUT ? 'TIMEOUT' : code === SD.BCR_ERR_NOREAD ? 'MEDIA_ABSENT' : 'READ_ERROR';
        events.scannerError(error);
      });
      SD.SkyDev_RegisterCallback(SD.EVT_OCR_DATA, (_, hex) => events.passport(SD.SkyDev_HexToStr(hex)));
      SD.SkyDev_RegisterCallback(SD.EVT_CAM_FRAME, (_, hex) => events.camera(SD.SkyDev_HexToStr(hex)));
      SD.SkyDev_RegisterCallback(SD.EVT_PIR_COUNT, (_, hex) => events.presence(parseInt(hex, 16)));
      SD.SkyDev_RegisterCallback(SD.EVT_DOOR_STATE, (dev, hex) => {
        if (parseInt(hex, 16) === SD.DOOR_ST_JAM) {
          telemetry.emit('gate.log', { level: 'warn', msg: 'door ' + dev + ' reports JAM' });
        }
      });
      SD.SkyDev_RegisterCallback(SD.EVT_LINK, () => {
        if (stopped || retry) return;
        clearInterval(poll);
        events.offline('SkyDev agent link lost');
        retry = setTimeout(() => {
          retry = undefined;
          this.start(events);
        }, 2000);
      });
      SD.SkyDev_Init(agent, 'EGATE-' + gateId, (rc, banner) => {
        if (rc !== SD.SKYDEV_OK) return events.offline('SkyDev init failed rc=' + rc);
        telemetry.emit('gate.log', { level: 'info', msg: 'SkyDev agent ' + banner });
        SD.SkyDev_PirEnable(1);
        clearInterval(poll);
        poll = setInterval(SD.SkyDev_Poll, 40);
        events.ready();
      });
    },
    enable: (reader, enabled) => readers[reader](enabled ? 1 : 0),
    light: (color, blink) => SD.SkyDev_SetLed(colors[color] | (blink ? SD.LED_BLINK : 0)),
    door(name, cmd, complete) {
      const which = name === 'entry' ? SD.DOOR_ENTRY : SD.DOOR_EXIT;
      const command = cmd === 'OPEN' ? SD.DOOR_CMD_OPEN : SD.DOOR_CMD_CLOSE;
      SD.SkyDev_DoorCmd(which, command, rc => complete(rc === SD.SKYDEV_OK ? 'OK' : rc === SD.SKYDEV_E_JAM ? 'JAMMED' : 'BUSY'));
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      clearInterval(poll);
      SD.SkyDev_Shutdown();
    },
  };
}
