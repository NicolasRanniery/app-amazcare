import { DrawerId, Medication } from '../domain/types';
import { getEffectiveTimes } from '../domain/schedule';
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

function normalizeHost(rawHost: string): string {
  const trimmed = (rawHost || 'http://amazcare.local').trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://amazcare.local';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 4000
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, options);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class HttpDeviceGateway implements DeviceGateway {
  private baseUrl: string;
  private wsUrl: string;
  private statusSubject: SimpleObservable<DeviceStatus>;
  private eventSubject: SimpleObservable<DeviceEvent | null>;
  private socket: WebSocket | null = null;
  private pollInterval: ReturnType<typeof setInterval> | null = null;
  private activeAlarmDrawers: DrawerId[] = [];
  private wsConnected = false;
  private disposed = false;

  constructor(host: string = 'http://amazcare.local') {
    this.baseUrl = normalizeHost(host);
    this.wsUrl = this.baseUrl.replace(/^http/i, 'ws') + '/ws';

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

  disconnect(): void {
    this.disposed = true;
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    if (this.socket) {
      try {
        this.socket.close();
      } catch {}
      this.socket = null;
    }
    this.wsConnected = false;
  }

  private connect(): void {
    try {
      this.fetchStatus();
      // Polling rápido (2s) garante leitura em tempo real mesmo sem WebSocket
      this.pollInterval = setInterval(() => this.fetchStatus(), 2000);

      if (typeof WebSocket !== 'undefined') {
        try {
          this.socket = new WebSocket(this.wsUrl);
          this.socket.onopen = () => {
            this.wsConnected = true;
          };
          this.socket.onclose = () => {
            this.wsConnected = false;
          };
          this.socket.onmessage = (event) => {
            if (this.disposed) return;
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
              if (data.tipo === 'sensor' && data.gaveta) {
                const drawer = Number(data.gaveta) as DrawerId;
                const isOpen = Number(data.estado) === 1;
                this.handleDrawerTransitionFromPoll(drawer, isOpen);
                return;
              }
              this.eventSubject.next(data as DeviceEvent);
            } catch {}
          };
          this.socket.onerror = () => {
            this.wsConnected = false;
          };
        } catch {
          this.wsConnected = false;
        }
      }
    } catch {
      this.markOffline();
    }
  }

  private markOffline(): void {
    if (this.disposed) return;
    const cur = this.statusSubject.getValue();
    if (cur.online) {
      this.eventSubject.next({
        type: 'BOX_OFFLINE',
        at: new Date().toISOString(),
      });
    }
    this.statusSubject.next({ ...cur, online: false });
  }

  private handleDrawerTransitionFromPoll(drawer: DrawerId, isOpen: boolean): void {
    const nowIso = new Date().toISOString();
    const isAlarmActive = this.activeAlarmDrawers.length > 0;
    const isCorrect = this.activeAlarmDrawers.includes(drawer);

    if (isOpen) {
      if (isAlarmActive && isCorrect) {
        this.eventSubject.next({
          type: 'DRAWER_OPENED',
          drawer,
          correct: true,
          scheduled: true,
          at: nowIso,
        });
      } else if (isAlarmActive && !isCorrect) {
        this.eventSubject.next({
          type: 'WRONG_DRAWER',
          drawer,
          expected: [...this.activeAlarmDrawers],
          at: nowIso,
        });
      } else {
        this.eventSubject.next({
          type: 'OUT_OF_SCHEDULE_OPEN',
          drawer,
          at: nowIso,
        });
      }
    } else {
      const prev = this.statusSubject.getValue();
      const wasAcceptedForDose =
        prev.drawers[drawer]?.workflowState === 'ABERTA_PARA_TOMADA' ||
        (isAlarmActive && isCorrect);
      if (wasAcceptedForDose) {
        this.activeAlarmDrawers = this.activeAlarmDrawers.filter((d) => d !== drawer);
      }
      this.eventSubject.next({
        type: 'DRAWER_CLOSED',
        drawer,
        completedDose: wasAcceptedForDose,
        openedAt: prev.drawers[drawer]?.openedAt,
        at: nowIso,
      });
    }
  }

  async ping(): Promise<{
    ok: boolean;
    latencyMs: number;
    message: string;
    rssi?: number;
  }> {
    const start = Date.now();
    try {
      const res = await fetchWithTimeout(`${this.baseUrl}/status`, {}, 4000);
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        return {
          ok: false,
          latencyMs,
          message: `ESP32 respondeu com HTTP ${res.status}.`,
        };
      }
      const data = await res.json();
      await this.fetchStatus();
      return {
        ok: true,
        latencyMs,
        rssi: typeof data?.wifi?.rssi === 'number' ? data.wifi.rssi : undefined,
        message: `Conectado em ${this.baseUrl} (${latencyMs} ms)`,
      };
    } catch (e: any) {
      const latencyMs = Date.now() - start;
      return {
        ok: false,
        latencyMs,
        message:
          e?.name === 'AbortError'
            ? `Tempo esgotado ao tentar acessar ${this.baseUrl}`
            : `Não foi possível alcançar ${this.baseUrl}. Verifique Wi-Fi e IP.`,
      };
    }
  }

  private async fetchStatus(): Promise<void> {
    if (this.disposed) return;
    try {
      const res = await fetchWithTimeout(`${this.baseUrl}/status`, {}, 3500);
      if (!res.ok) throw new Error('Status not ok');
      const data = await res.json();
      if (this.disposed) return;

      const prev = this.statusSubject.getValue();
      const drawers: Record<DrawerId, DrawerHardwareStatus> = {
        1: { open: false, led: 'off', workflowState: 'OCIOSA' },
        2: { open: false, led: 'off', workflowState: 'OCIOSA' },
        3: { open: false, led: 'off', workflowState: 'OCIOSA' },
        4: { open: false, led: 'off', workflowState: 'OCIOSA' },
        5: { open: false, led: 'off', workflowState: 'OCIOSA' },
        6: { open: false, led: 'off', workflowState: 'OCIOSA' },
      };

      const transitions: Array<{ drawer: DrawerId; open: boolean }> = [];

      if (Array.isArray(data.drawers)) {
        for (const d of data.drawers) {
          const id = Number(d.id) as DrawerId;
          if (drawers[id]) {
            const isOpen = !!d.open;
            const prevOpen = prev.drawers[id]?.open ?? false;
            const led: LedMode = d.led || 'off';
            drawers[id] = {
              open: isOpen,
              led,
              openedAt: isOpen
                ? prev.drawers[id]?.openedAt || new Date().toISOString()
                : undefined,
              workflowState: isOpen
                ? led === 'on' || this.activeAlarmDrawers.includes(id)
                  ? 'ABERTA_PARA_TOMADA'
                  : 'ABERTA_SEM_DOSE'
                : led === 'blink'
                ? 'ALERTANDO'
                : 'OCIOSA',
            };
            if (prev.online && isOpen !== prevOpen && !this.wsConnected) {
              transitions.push({ drawer: id, open: isOpen });
            }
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

      for (const tr of transitions) {
        this.handleDrawerTransitionFromPoll(tr.drawer, tr.open);
      }
    } catch {
      this.markOffline();
    }
  }

  async syncSchedule(meds: Medication[]): Promise<void> {
    try {
      const payload = {
        syncAt: new Date().toISOString(),
        schedules: meds
          .filter((m) => !m.archivedAt && !m.paused)
          .map((m) => ({
            drawer: m.drawer,
            medicationId: m.id,
            times: getEffectiveTimes(m),
          })),
      };

      await fetchWithTimeout(`${this.baseUrl}/schedule`, {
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
      await fetchWithTimeout(`${this.baseUrl}/cmd`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: 'sync', leds, buzzer }),
      });
    } catch {}
  }

  async triggerAlarm(drawers: DrawerId[]): Promise<void> {
    this.activeAlarmDrawers = Array.from(new Set(drawers));
    try {
      await fetchWithTimeout(`${this.baseUrl}/alarm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', drawers: this.activeAlarmDrawers }),
      });
    } catch {}
  }

  async stopAlarm(drawers?: DrawerId[]): Promise<void> {
    if (!drawers || drawers.length === 0) {
      this.activeAlarmDrawers = [];
    } else {
      this.activeAlarmDrawers = this.activeAlarmDrawers.filter(
        (d) => !drawers.includes(d)
      );
    }
    try {
      await fetchWithTimeout(`${this.baseUrl}/alarm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop', drawers }),
      });
    } catch {}
  }

  async testDrawer(drawer: DrawerId): Promise<void> {
    try {
      await fetchWithTimeout(`${this.baseUrl}/cmd`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: 'teste', gaveta: drawer }),
      });
      this.eventSubject.next({
        type: 'TEST_DRAWER',
        drawer,
        at: new Date().toISOString(),
      });
    } catch {}
  }

  async acceptEarlyDose(drawer: DrawerId): Promise<void> {
    if (!this.activeAlarmDrawers.includes(drawer)) {
      this.activeAlarmDrawers.push(drawer);
    }
    await this.syncState(
      ([1, 2, 3, 4, 5, 6] as DrawerId[]).map((id) =>
        id === drawer ? 'on' : this.statusSubject.getValue().drawers[id].led
      ),
      'off'
    );
  }

  async triggerDuplicateWarning(drawer: DrawerId): Promise<void> {
    await this.syncState(
      ([1, 2, 3, 4, 5, 6] as DrawerId[]).map((id) =>
        id === drawer ? 'fast_blink' : 'off'
      ),
      'beep_triplo'
    );
  }

  async triggerLongOpenReminder(drawer: DrawerId): Promise<void> {
    await fetchWithTimeout(`${this.baseUrl}/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: 'buzzer', modo: 'beep_curto', gaveta: drawer }),
    }).catch(() => {});
  }

  async openDrawer(drawer: DrawerId): Promise<void> {
    try {
      await fetchWithTimeout(`${this.baseUrl}/drawer/${drawer}/open`, {
        method: 'POST',
      });
      await this.fetchStatus();
    } catch {}
  }

  async closeDrawer(drawer: DrawerId): Promise<void> {
    try {
      await fetchWithTimeout(`${this.baseUrl}/drawer/${drawer}/close`, {
        method: 'POST',
      });
      await this.fetchStatus();
    } catch {}
  }
}
