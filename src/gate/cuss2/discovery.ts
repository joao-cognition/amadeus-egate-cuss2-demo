import { type EnvironmentComponent, DeviceTypes, MediaTypes } from 'cuss2-typescript-models';
import type { GateConfig } from '../../shared/data';
import type { DeviceName } from '../../platform/hardware';

export function discover(components: EnvironmentComponent[], gate: GateConfig) {
  if (gate.requireFace && !gate.requirePassport) throw new Error('Face matching requires a passport');
  const ids = new Map<DeviceName, number>();
  for (const component of components) {
    const { componentID, componentDescription = '', componentType, componentCharacteristics = [] } = component;
    if (typeof componentID !== 'number' || !Number.isInteger(componentID)) continue;
    const media = componentCharacteristics.flatMap(c => c.mediaTypesList ?? []);
    const devices = componentCharacteristics.flatMap(c => c.deviceTypesList ?? []);
    const data = componentCharacteristics.flatMap(c => c.dsTypesList ?? []);
    let name: DeviceName | undefined;
    if (componentType === 'DATA_INPUT') {
      if (media.includes(MediaTypes.BARCODE) || data.some(t => /^DS_TYPES_(BARCODE|SCAN_)/.test(t))) name = 'scanner';
      else if (media.includes(MediaTypes.PASSPORT) || data.some(t => t === 'DS_TYPES_CODELINE')) name = 'docreader';
      else if (devices.includes(DeviceTypes.CAMERA)) name = 'camera';
      else if (/^GATE-PROFILE mantrap presence/i.test(componentDescription)) name = 'presence';
    } else if (componentType === 'USER_OUTPUT') {
      if (devices.includes(DeviceTypes.ILLUMINATION)) name = 'light';
      else if (/^GATE-PROFILE entry door/i.test(componentDescription)) name = 'entryDoor';
      else if (/^GATE-PROFILE exit door/i.test(componentDescription)) name = 'exitDoor';
    }
    if (!name) continue;
    if (ids.has(name) || [...ids.values()].includes(componentID)) throw new Error('Ambiguous component: ' + name);
    ids.set(name, componentID);
  }
  const required: DeviceName[] = ['scanner', 'light', 'entryDoor', 'exitDoor', 'presence'];
  if (gate.requirePassport) required.push('docreader');
  if (gate.requireFace) required.push('camera');
  const missing = required.filter(name => !ids.has(name));
  if (missing.length) throw new Error('Missing required CUSS 2 components: ' + missing.join(', '));
  return ids;
}
