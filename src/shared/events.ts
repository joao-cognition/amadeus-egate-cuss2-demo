/** Telemetry events shared by the gate app, the platforms and the digital twin. */
export type EventSource = 'gate' | 'platform' | 'runner' | 'twin';

export type PipelineStep = 'bcbp' | 'flight' | 'boarded' | 'passport' | 'face' | 'doors';
export type StepStatus = 'active' | 'ok' | 'fail' | 'skip';
export type DoorName = 'entry' | 'exit';
export type DoorState = 'CLOSED' | 'OPENING' | 'OPEN' | 'CLOSING' | 'JAMMED';
export type LightColor = 'green' | 'amber' | 'red' | 'off';
export type GateState = 'STARTING' | 'READY' | 'PROCESSING' | 'ALARM' | 'OUT_OF_SERVICE' | 'OFFLINE';
export type PassengerPhase =
  | 'queue' | 'scanning' | 'entering' | 'mantrap' | 'exiting' | 'returning'
  | 'passed' | 'turned_away' | 'returned' | 'stepped_back' | 'held' | 'gave_up';

export interface TwinEvent {
  ts: number;
  src: EventSource;
  type: string;
  [key: string]: unknown;
}

export const TERMINAL_PHASES: PassengerPhase[] = ['passed', 'turned_away', 'returned', 'stepped_back', 'held', 'gave_up'];
