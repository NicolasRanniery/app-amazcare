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

export class MockDeviceGateway implements DeviceGateway {
  private statusSubject: SimpleObservable<DeviceStatus>;
  private eventSubject: SimpleObservable<DeviceEvent | null>;
  private activeAlarmDrawers: DrawerId[] = [];
  private syncedMedications: Medication[] = [];
  private testTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const initialDrawers: Record<DrawerId, DrawerHardwareStatus> = {
      1: { open: false, led: 'off', workflowState: 'OCIOSA' },
      2: { open: false, led: 'off', workflowState: 'OCIOSA' },
      3: { open: false, led: 'off', workflowState: 'OCIOSA' },
      4: { open: false, led: 'off', workflowState: 'OCIOSA' },
      5: { open: false, led: 'off', workflowState: 'OCIOSA' },
      6: { open: false, led: 'off', workflowState: 'OCIOSA' },
    };

    const nowIso = new Date().toISOString();
    const initialStatus: DeviceStatus = {
      online: true,
      lastSyncAt: nowIso,
      lastHeartbeatAt: nowIso,
      clockOk: true,
      drawers: initialDrawers,
      buzzer: false,
      buzzerMode: 'off',
    };

    this.statusSubject = new SimpleObservable<DeviceStatus>(initialStatus);
    this.eventSubject = new SimpleObservable<DeviceEvent | null>(null);
  }

  get status$(): ObservableLike<DeviceStatus> {
    return this.statusSubject;
  }

  get events$(): ObservableLike<DeviceEvent | null> {
    return this.eventSubject;
  }

  async syncSchedule(meds: Medication[]): Promise<void> {
    this.syncedMedications = [...meds];
    const current = this.statusSubject.getValue();
    const nowIso = new Date().toISOString();
    this.statusSubject.next({
      ...current,
      lastSyncAt: nowIso,
      lastHeartbeatAt: nowIso,
      clockOk: true,
    });
  }

  async syncState(leds: LedMode[], buzzer: BuzzerMode): Promise<void> {
    const current = this.statusSubject.getValue();
    const updatedDrawers = { ...current.drawers };
    ([1, 2, 3, 4, 5, 6] as DrawerId[]).forEach((id, idx) => {
      updatedDrawers[id] = {
        ...updatedDrawers[id],
        led: leds[idx] ?? 'off',
      };
    });

    this.statusSubject.next({
      ...current,
      drawers: updatedDrawers,
      buzzer: buzzer !== 'off',
      buzzerMode: buzzer,
      lastSyncAt: new Date().toISOString(),
    });
  }

  async triggerAlarm(drawers: DrawerId[]): Promise<void> {
    this.activeAlarmDrawers = Array.from(new Set(drawers));
    const current = this.statusSubject.getValue();
    const updatedDrawers = { ...current.drawers };

    for (const d of this.activeAlarmDrawers) {
      updatedDrawers[d] = {
        ...updatedDrawers[d],
        led: updatedDrawers[d].open ? 'on' : 'blink',
        workflowState: updatedDrawers[d].open ? 'ABERTA_PARA_TOMADA' : 'ALERTANDO',
      };
    }

    const anyAlerting = ([1, 2, 3, 4, 5, 6] as DrawerId[]).some(
      (id) => updatedDrawers[id].workflowState === 'ALERTANDO'
    );

    this.statusSubject.next({
      ...current,
      buzzer: anyAlerting,
      buzzerMode: anyAlerting ? 'on' : 'off',
      drawers: updatedDrawers,
    });

    this.eventSubject.next({
      type: 'ALARM_STARTED',
      drawers: this.activeAlarmDrawers,
      at: new Date().toISOString(),
    });
  }

  async stopAlarm(drawers?: DrawerId[]): Promise<void> {
    const targets = drawers && drawers.length > 0 ? drawers : ([1, 2, 3, 4, 5, 6] as DrawerId[]);
    this.activeAlarmDrawers = this.activeAlarmDrawers.filter(
      (d) => !targets.includes(d)
    );

    const current = this.statusSubject.getValue();
    const updatedDrawers = { ...current.drawers };

    for (const key of targets) {
      updatedDrawers[key] = {
        ...updatedDrawers[key],
        led: 'off',
        workflowState: updatedDrawers[key].open ? 'ABERTA_SEM_DOSE' : 'OCIOSA',
      };
    }

    const anyStillAlerting = ([1, 2, 3, 4, 5, 6] as DrawerId[]).some(
      (id) => updatedDrawers[id].workflowState === 'ALERTANDO'
    );

    this.statusSubject.next({
      ...current,
      buzzer: anyStillAlerting,
      buzzerMode: anyStillAlerting ? 'on' : 'off',
      drawers: updatedDrawers,
    });
  }

  async testDrawer(drawer: DrawerId): Promise<void> {
    if (this.testTimer) {
      clearTimeout(this.testTimer);
      this.testTimer = null;
    }

    const current = this.statusSubject.getValue();
    const prevLed = current.drawers[drawer].led;
    const prevBuzzer = current.buzzer;
    const prevBuzzerMode = current.buzzerMode;

    this.statusSubject.next({
      ...current,
      buzzer: true,
      buzzerMode: 'beep_curto',
      drawers: {
        ...current.drawers,
        [drawer]: {
          ...current.drawers[drawer],
          led: 'on',
        },
      },
    });

    this.eventSubject.next({
      type: 'TEST_DRAWER',
      drawer,
      at: new Date().toISOString(),
    });

    this.testTimer = setTimeout(() => {
      const latest = this.statusSubject.getValue();
      if (latest.drawers[drawer].workflowState === 'OCIOSA') {
        this.statusSubject.next({
          ...latest,
          buzzer: prevBuzzer,
          buzzerMode: prevBuzzerMode,
          drawers: {
            ...latest.drawers,
            [drawer]: {
              ...latest.drawers[drawer],
              led: prevLed,
            },
          },
        });
      }
    }, 1500);
  }

  async acceptEarlyDose(drawer: DrawerId): Promise<void> {
    const current = this.statusSubject.getValue();
    if (!this.activeAlarmDrawers.includes(drawer)) {
      this.activeAlarmDrawers.push(drawer);
    }
    const updatedDrawers = {
      ...current.drawers,
      [drawer]: {
        ...current.drawers[drawer],
        led: 'on' as LedMode,
        workflowState: 'ABERTA_PARA_TOMADA' as const,
      },
    };
    const anyAlerting = ([1, 2, 3, 4, 5, 6] as DrawerId[]).some(
      (id) => updatedDrawers[id].workflowState === 'ALERTANDO'
    );

    this.statusSubject.next({
      ...current,
      buzzer: anyAlerting,
      buzzerMode: anyAlerting ? 'on' : 'off',
      drawers: updatedDrawers,
    });
  }

  async triggerDuplicateWarning(drawer: DrawerId): Promise<void> {
    const current = this.statusSubject.getValue();
    this.statusSubject.next({
      ...current,
      buzzer: true,
      buzzerMode: 'beep_triplo',
      drawers: {
        ...current.drawers,
        [drawer]: {
          ...current.drawers[drawer],
          led: 'fast_blink',
          workflowState: 'ABERTA_SEM_DOSE',
        },
      },
    });
  }

  async triggerLongOpenReminder(drawer: DrawerId): Promise<void> {
    const current = this.statusSubject.getValue();
    if (!current.drawers[drawer].open) return;
    this.statusSubject.next({
      ...current,
      buzzer: true,
      buzzerMode: 'beep_curto',
    });
  }

  async simulateSensorNoise(drawer: DrawerId): Promise<void> {
    // Simula pulso elétrico curto (< 200ms) filtrado pelo debounce (Seção 10.3 e 14.8)
    this.eventSubject.next({
      type: 'SENSOR_NOISE_IGNORED',
      drawer,
      durationMs: 85,
      at: new Date().toISOString(),
    });
  }

  async openDrawer(drawer: DrawerId): Promise<void> {
    const nowIso = new Date().toISOString();
    const current = this.statusSubject.getValue();
    const updatedDrawers = { ...current.drawers };
    const isAlarmActive = this.activeAlarmDrawers.length > 0;
    const isCorrect = this.activeAlarmDrawers.includes(drawer);

    if (isAlarmActive && isCorrect) {
      // Gaveta correta: muda de ALERTANDO para ABERTA_PARA_TOMADA, LED fixo ('on')
      updatedDrawers[drawer] = {
        ...updatedDrawers[drawer],
        open: true,
        led: 'on',
        workflowState: 'ABERTA_PARA_TOMADA',
        openedAt: nowIso,
      };

      // O buzzer só silencia quando nenhuma gaveta permanecer em ALERTANDO
      const anyStillAlerting = ([1, 2, 3, 4, 5, 6] as DrawerId[]).some(
        (id) => updatedDrawers[id].workflowState === 'ALERTANDO'
      );

      this.statusSubject.next({
        ...current,
        buzzer: anyStillAlerting,
        buzzerMode: anyStillAlerting ? 'on' : 'off',
        drawers: updatedDrawers,
      });

      this.eventSubject.next({
        type: 'DRAWER_OPENED',
        drawer,
        correct: true,
        scheduled: true,
        at: nowIso,
      });
    } else if (isAlarmActive && !isCorrect) {
      // Gaveta errada aberta durante alarme
      updatedDrawers[drawer] = {
        ...updatedDrawers[drawer],
        open: true,
        workflowState: 'ABERTA_SEM_DOSE',
        openedAt: nowIso,
      };

      this.statusSubject.next({
        ...current,
        drawers: updatedDrawers,
      });

      this.eventSubject.next({
        type: 'WRONG_DRAWER',
        drawer,
        expected: [...this.activeAlarmDrawers],
        at: nowIso,
      });
    } else {
      // Abertura sem alarme ativo: entra em ABERTA_SEM_DOSE;
      // o app classifica se é antecipada, repetição indevida ou abertura fora de horário
      updatedDrawers[drawer] = {
        ...updatedDrawers[drawer],
        open: true,
        workflowState: 'ABERTA_SEM_DOSE',
        openedAt: nowIso,
      };

      this.statusSubject.next({
        ...current,
        drawers: updatedDrawers,
      });

      this.eventSubject.next({
        type: 'OUT_OF_SCHEDULE_OPEN',
        drawer,
        at: nowIso,
      });
    }
  }

  async closeDrawer(drawer: DrawerId): Promise<void> {
    const nowIso = new Date().toISOString();
    const current = this.statusSubject.getValue();
    const updatedDrawers = { ...current.drawers };
    const prevDrawer = updatedDrawers[drawer];

    const completedDose = prevDrawer.workflowState === 'ABERTA_PARA_TOMADA';
    const openedAt = prevDrawer.openedAt;

    updatedDrawers[drawer] = {
      open: false,
      led: 'off',
      workflowState: 'OCIOSA',
      openedAt: undefined,
    };

    if (completedDose) {
      this.activeAlarmDrawers = this.activeAlarmDrawers.filter(
        (d) => d !== drawer
      );
    }

    const anyStillAlerting = ([1, 2, 3, 4, 5, 6] as DrawerId[]).some(
      (id) => updatedDrawers[id].workflowState === 'ALERTANDO'
    );

    this.statusSubject.next({
      ...current,
      buzzer: anyStillAlerting,
      buzzerMode: anyStillAlerting ? 'on' : 'off',
      drawers: updatedDrawers,
    });

    this.eventSubject.next({
      type: 'DRAWER_CLOSED',
      drawer,
      completedDose,
      openedAt,
      at: nowIso,
    });
  }

  async setLed(drawer: DrawerId, mode: LedMode): Promise<void> {
    const current = this.statusSubject.getValue();
    this.statusSubject.next({
      ...current,
      drawers: {
        ...current.drawers,
        [drawer]: {
          ...current.drawers[drawer],
          led: mode,
        },
      },
    });
  }

  async setBuzzer(on: boolean, mode?: BuzzerMode): Promise<void> {
    const current = this.statusSubject.getValue();
    this.statusSubject.next({
      ...current,
      buzzer: on,
      buzzerMode: mode ?? (on ? 'on' : 'off'),
    });
  }

  toggleWifi(): void {
    const current = this.statusSubject.getValue();
    const nextOnline = !current.online;
    const nowIso = new Date().toISOString();

    this.statusSubject.next({
      ...current,
      online: nextOnline,
      lastHeartbeatAt: nextOnline ? nowIso : current.lastHeartbeatAt,
      lastSyncAt: nextOnline ? nowIso : current.lastSyncAt,
    });

    this.eventSubject.next({
      type: nextOnline ? 'BOX_ONLINE' : 'BOX_OFFLINE',
      at: nowIso,
    });

    if (nextOnline) {
      // Seção 6.4: Ao reconectar, sincroniza estado completo de LEDs e buzzer
      const leds = ([1, 2, 3, 4, 5, 6] as DrawerId[]).map(
        (id) => current.drawers[id].led
      );
      this.syncState(leds, current.buzzerMode);
    }
  }
}
