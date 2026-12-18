import type { DeviceName } from '../hardware';

/**
 * CUSS 2 component list for an e-gate lane. Barcode reader, document reader, camera and
 * illumination use standard CUSS 2 characteristics. CUSS 2 has no e-gate door or presence
 * sensor type, so those are exposed as generic components following the "gate profile"
 * described in docs/cuss2-gate-profile.md.
 */
export interface ComponentDef {
  componentID: number;
  device: DeviceName;
  componentDescription: string;
  componentType: string;
  componentCharacteristics: Array<{ mediaTypesList: string[]; dsTypesList?: string[]; deviceTypesList?: string[] }>;
}

export const GATE_COMPONENTS: ComponentDef[] = [
  { componentID: 1, device: 'scanner', componentDescription: 'Boarding pass 2D barcode reader', componentType: 'DATA_INPUT',
    componentCharacteristics: [{ mediaTypesList: ['BARCODE', 'BOARDINGPASS'], dsTypesList: ['DS_TYPES_BARCODE', 'DS_TYPES_SCAN_PDF417', 'DS_TYPES_SCAN_AZTEC', 'DS_TYPES_SCAN_QR'], deviceTypesList: ['READ'] }] },
  { componentID: 2, device: 'docreader', componentDescription: 'Passport reader (MRZ / ePassport)', componentType: 'DATA_INPUT',
    componentCharacteristics: [{ mediaTypesList: ['PASSPORT'], dsTypesList: ['DS_TYPES_CODELINE', 'DS_TYPES_EPASSPORT_DG1'], deviceTypesList: ['FLATBED'] }] },
  { componentID: 3, device: 'camera', componentDescription: 'Face capture camera', componentType: 'DATA_INPUT',
    componentCharacteristics: [{ mediaTypesList: ['IMAGE'], dsTypesList: ['DS_TYPES_IMAGE_JPG'], deviceTypesList: ['CAMERA'] }] },
  { componentID: 4, device: 'light', componentDescription: 'Lane status illumination', componentType: 'USER_OUTPUT',
    componentCharacteristics: [{ mediaTypesList: ['VISUAL'], deviceTypesList: ['ILLUMINATION'] }] },
  { componentID: 5, device: 'entryDoor', componentDescription: 'GATE-PROFILE entry door actuator', componentType: 'USER_OUTPUT',
    componentCharacteristics: [{ mediaTypesList: [], deviceTypesList: ['MOTORIZED'] }] },
  { componentID: 6, device: 'exitDoor', componentDescription: 'GATE-PROFILE exit door actuator', componentType: 'USER_OUTPUT',
    componentCharacteristics: [{ mediaTypesList: [], deviceTypesList: ['MOTORIZED'] }] },
  { componentID: 7, device: 'presence', componentDescription: 'GATE-PROFILE mantrap presence sensor', componentType: 'DATA_INPUT',
    componentCharacteristics: [{ mediaTypesList: [], deviceTypesList: ['EXTERNAL'] }] },
];

export const componentFor = (device: DeviceName) => GATE_COMPONENTS.find((c) => c.device === device)!;
export const componentById = (id: number) => GATE_COMPONENTS.find((c) => c.componentID === id);
