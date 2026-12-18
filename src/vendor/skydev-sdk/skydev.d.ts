export declare const SKYDEV_OK: number, SKYDEV_E_NOTINIT: number, SKYDEV_E_COMM: number, SKYDEV_E_BUSY: number,
  SKYDEV_E_BADCMD: number, SKYDEV_E_JAM: number, SKYDEV_E_TIMEOUT: number;
export declare const EVT_BCR_DATA: number, EVT_BCR_ERR: number, EVT_OCR_DATA: number, EVT_CAM_FRAME: number,
  EVT_PIR_COUNT: number, EVT_DOOR_STATE: number, EVT_LINK: number;
export declare const BCR_ERR_NOREAD: number, BCR_ERR_TIMEOUT: number;
export declare const LED_OFF: number, LED_GREEN: number, LED_AMBER: number, LED_RED: number, LED_BLINK: number;
export declare const DOOR_ENTRY: number, DOOR_EXIT: number, DOOR_CMD_CLOSE: number, DOOR_CMD_OPEN: number;
export declare const DOOR_ST_CLOSED: number, DOOR_ST_OPENING: number, DOOR_ST_OPEN: number, DOOR_ST_CLOSING: number, DOOR_ST_JAM: number;
export declare function SkyDev_Init(agent: string, appId: string, cb?: (rc: number, banner: string) => void): number;
export declare function SkyDev_RegisterCallback(evt: number, fn: (dev: number, payloadHex: string) => void): number;
export declare function SkyDev_Poll(): number;
export declare function SkyDev_BcrEnable(on: boolean | number): number;
export declare function SkyDev_OcrEnable(on: boolean | number): number;
export declare function SkyDev_CamEnable(on: boolean | number): number;
export declare function SkyDev_PirEnable(on: boolean | number): number;
export declare function SkyDev_SetLed(mask: number): number;
export declare function SkyDev_DoorCmd(door: number, cmd: number, cb?: (rc: number) => void): number;
export declare function SkyDev_BcrStrip(hex: string): string;
export declare function SkyDev_HexToStr(hex: string): string;
export declare function SkyDev_GetLastError(): number;
export declare function SkyDev_Shutdown(): number;
