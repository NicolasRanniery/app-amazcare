import { DrawerId, Medication } from '../domain/types';

export type LedMode = 'off' | 'blink' | 'fast_blink' | 'on';

export type BuzzerMode = 'off' | 'on' | 'beep_curto' | 'beep_triplo';

export type DrawerWorkflowState =
  | 'OCIOSA'
  | 'ALERTANDO'
  | 'ABERTA_PARA_TOMADA'
  | 'CONCLUIDA'
  | 'ABERTA_SEM_DOSE';

export interface DrawerHardwareStatus {
  open: boolean;
  led: LedMode;
  workflowState: DrawerWorkflowState;
  openedAt?: string;
}

export interface DeviceStatus {
  online: boolean;
  lastSyncAt?: string;
  lastHeartbeatAt?: string;
  clockOk: boolean;
  drawers: Record<DrawerId, DrawerHardwareStatus>;
  buzzer: boolean;
  buzzerMode: BuzzerMode;
}

export type DeviceEvent =
  | { type: 'ALARM_STARTED'; drawers: DrawerId[]; at: string }
  | {
      type: 'DRAWER_OPENED';
      drawer: DrawerId;
      at: string;
      correct: boolean;
      scheduled: boolean;
    }
  | {
      type: 'DRAWER_CLOSED';
      drawer: DrawerId;
      at: string;
      completedDose?: boolean;
      openedAt?: string;
    }
  | { type: 'WRONG_DRAWER'; drawer: DrawerId; at: string; expected: DrawerId[] }
  | { type: 'OUT_OF_SCHEDULE_OPEN'; drawer: DrawerId; at: string }
  | { type: 'SENSOR_NOISE_IGNORED'; drawer: DrawerId; at: string; durationMs: number }
  | { type: 'BOX_ONLINE'; at: string }
  | { type: 'BOX_OFFLINE'; at: string }
  | { type: 'TEST_DRAWER'; drawer: DrawerId; at: string };

export type Unsubscribe = () => void;

export interface ObservableLike<T> {
  subscribe(callback: (value: T) => void): Unsubscribe;
  getValue(): T;
}

export interface DeviceGateway {
  readonly status$: ObservableLike<DeviceStatus>;
  readonly events$: ObservableLike<DeviceEvent | null>;

  syncSchedule(meds: Medication[]): Promise<void>;
  syncState(leds: LedMode[], buzzer: BuzzerMode): Promise<void>;
  openDrawer(drawer: DrawerId): Promise<void>;
  closeDrawer(drawer: DrawerId): Promise<void>;
  triggerAlarm(drawers: DrawerId[]): Promise<void>;
  stopAlarm(drawers?: DrawerId[]): Promise<void>;
  testDrawer(drawer: DrawerId): Promise<void>;
  acceptEarlyDose?(drawer: DrawerId): Promise<void>;
  triggerDuplicateWarning?(drawer: DrawerId): Promise<void>;
  triggerLongOpenReminder?(drawer: DrawerId): Promise<void>;
  simulateSensorNoise?(drawer: DrawerId): Promise<void>;
  toggleWifi?(): void;
  setLed?(drawer: DrawerId, mode: LedMode): Promise<void>;
  setBuzzer?(on: boolean, mode?: BuzzerMode): Promise<void>;
  disconnect?(): void;
  ping?(): Promise<{ ok: boolean; latencyMs: number; message: string; rssi?: number }>;
}
