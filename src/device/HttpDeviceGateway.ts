import { DrawerId, Medication } from '../domain/types';
import {
  DeviceGateway,
  DeviceStatus,
  DeviceEvent,
  LedMode,
  BuzzerMode,
  DrawerHardwareStatus,
  ObservableLike,
  Unsubscribe,
} from './DeviceGateway';

class SimpleObservable<T> implements ObservableLike<T> {
  private listeners: Array<(value: T) => void> = [];
  private currentValue: T;

  constructor(initialValue: T) {
    this.currentValue = initialValue;
  }

  getValue(): T {
    return this.currentValue;
  }

  next(value: T): void {
    this.currentValue = value;
    for (const listener of this.listeners) {
      listener(value);
    }
  }

  subscribe(callback: (value: T) => void): Unsubscribe {
    this.listeners.push(callback);
    callback(this.currentValue);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== callback);
    };
  }
}

export class HttpDeviceGateway implements DeviceGateway {
  private baseUrl: string;
  private wsUrl: string;
  private statusSubject: SimpleObservable<DeviceStatus>;
  private eventSubject: SimpleObservable<DeviceEvent | null>;
  private socket: WebSocket | null = null;
  private pollInterval: ReturnType<typeof setInterval> | null = null;

  constructor(host: string = 'http://amazcare.local') {
    this.baseUrl = host;
    this.wsUrl = host.replace(/^http/, 'ws') + '/ws';

    const initialDrawers: Record<DrawerId, DrawerHardwareStatus> = {
      1: { open: false, led: 'off', workflowState: 'OCIOSA' },
      2: { open: false, led: 'off', workflowState: 'OCIOSA' },
      3: { open: false, led: 'off', workflowState: 'OCIOSA' },
      4: { open: false, led: 'off', workflowState: 'OCIOSA' },
      5: { open: false, led: 'off', workflowState: 'OCIOSA' },
      6: { open: false, led: 'off', workflowState: 'OCIOSA' },
    };

    this.statusSubject = new SimpleObservable<DeviceStatus>({
      online: false,
      clockOk: false,
      drawers: initialDrawers,
      buzzer: false,
      buzzerMode: 'off',
    });
    this.eventSubject = new SimpleObservable<DeviceEvent | null>(null);

    this.connect();
  }

  get status$(): ObservableLike<DeviceStatus> {
    return this.statusSubject;
  }

  get events$(): ObservableLike<DeviceEvent | null> {
    return this.eventSubject;
  }

  private connect(): void {
    try {
      this.fetchStatus();
      this.pollInterval = setInterval(() => this.fetchStatus(), 10000);

      if (typeof WebSocket !== 'undefined') {
        this.socket = new WebSocket(this.wsUrl);
        this.socket.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.tipo === 'heartbeat') {
              const cur = this.statusSubject.getValue();
              this.statusSubject.next({
                ...cur,
                online: true,
                lastHeartbeatAt: new Date().toISOString(),
              });
              return;
            }
            this.eventSubject.next(data as DeviceEvent);
          } catch {}
        };
        this.socket.onerror = () => {
          this.markOffline();
        };
      }
    } catch {
      this.markOffline();
    }
  }

  private markOffline(): void {
    const cur = this.statusSubject.getValue();
    if (cur.online) {
      this.eventSubject.next({
        type: 'BOX_OFFLINE',
        at: new Date().toISOString(),
      });
    }
    this.statusSubject.next({ ...cur, online: false });
  }

  private async fetchStatus(): Promise<void> {
    try {
      const res = await fetch(`${this.baseUrl}/status`);
      if (!res.ok) throw new Error('Status not ok');
      const data = await res.json();
      const prev = this.statusSubject.getValue();

      const drawers: Record<DrawerId, DrawerHardwareStatus> = {
        1: { open: false, led: 'off', workflowState: 'OCIOSA' },
        2: { open: false, led: 'off', workflowState: 'OCIOSA' },
        3: { open: false, led: 'off', workflowState: 'OCIOSA' },
        4: { open: false, led: 'off', workflowState: 'OCIOSA' },
        5: { open: false, led: 'off', workflowState: 'OCIOSA' },
        6: { open: false, led: 'off', workflowState: 'OCIOSA' },
      };

      if (Array.isArray(data.drawers)) {
        for (const d of data.drawers) {
          const id = d.id as DrawerId;
          if (drawers[id]) {
            const led: LedMode = d.led || 'off';
            drawers[id] = {
              open: !!d.open,
              led,
              workflowState: d.open
                ? led === 'on'
                  ? 'ABERTA_PARA_TOMADA'
                  : 'ABERTA_SEM_DOSE'
                : led === 'blink'
                ? 'ALERTANDO'
                : 'OCIOSA',
            };
          }
        }
      }

      const nowIso = new Date().toISOString();
      this.statusSubject.next({
        online: true,
        lastSyncAt: data.lastSyncAt || nowIso,
        lastHeartbeatAt: nowIso,
        clockOk: !!data.rtc?.synced,
        drawers,
        buzzer: !!data.buzzer,
        buzzerMode: data.buzzer ? 'on' : 'off',
      });

      if (!prev.online) {
        this.eventSubject.next({ type: 'BOX_ONLINE', at: nowIso });
        const leds = ([1, 2, 3, 4, 5, 6] as DrawerId[]).map(
          (id) => drawers[id].led
        );
        await this.syncState(leds, data.buzzer ? 'on' : 'off');
      }
    } catch {
      this.markOffline();
    }
  }

  async syncSchedule(meds: Medication[]): Promise<void> {
    try {
      const payload = {
        syncAt: new Date().toISOString(),
        schedules: meds.map((m) => ({
          drawer: m.drawer,
          medicationId: m.id,
          times: m.times,
        })),
      };

      await fetch(`${this.baseUrl}/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      console.warn('Failed to sync schedule with ESP32', e);
    }
  }

  async syncState(leds: LedMode[], buzzer: BuzzerMode): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/cmd`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: 'sync', leds, buzzer }),
      });
    } catch {}
  }

  async triggerAlarm(drawers: DrawerId[]): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/alarm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', drawers }),
      });
    } catch {}
  }

  async stopAlarm(drawers?: DrawerId[]): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/alarm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop', drawers }),
      });
    } catch {}
  }

  async testDrawer(drawer: DrawerId): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/cmd`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: 'teste', gaveta: drawer }),
      });
    } catch {}
  }

  async openDrawer(drawer: DrawerId): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/drawer/${drawer}/open`, { method: 'POST' });
    } catch {}
  }

  async closeDrawer(drawer: DrawerId): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/drawer/${drawer}/close`, { method: 'POST' });
    } catch {}
  }
}
