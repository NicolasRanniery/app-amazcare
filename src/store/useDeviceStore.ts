import { create } from 'zustand';
import { DrawerId } from '../domain/types';
import {
  DeviceGateway,
  DeviceStatus,
  DeviceEvent,
  LedMode,
  BuzzerMode,
  getDeviceGateway,
  switchDeviceGateway,
} from '../device';
import { useMedicationStore } from './useMedicationStore';
import { useSettingsStore } from './useSettingsStore';
import { classifyOutOfScheduleDrawerOpen } from '../domain/status';
import { hapticService } from '../services/hapticService';
import { speechService } from '../services/speechService';

export interface ActiveAlarmMoment {
  time: string;
  date: string;
  drawers: DrawerId[];
  medicationIds: string[];
  startedAtMs?: number;
  lastReminderAtMs?: number;
}

export interface DuplicateOpenWarning {
  drawer: DrawerId;
  medicationName: string;
  lastTakenTime: string;
}

export interface LateOpenPrompt {
  medicationId: string;
  medicationName: string;
  drawer: DrawerId;
  scheduledFor: string;
  time: string;
}

export interface AutoMissedNotice {
  medicationName: string;
  time: string;
  drawer: DrawerId;
}

interface DeviceState {
  status: DeviceStatus;
  lastEvent: DeviceEvent | null;
  activeAlarm: ActiveAlarmMoment | null;
  earlyDoseByDrawer: Partial<Record<DrawerId, string>>;
  snoozedUntil: Record<string, number>;
  duplicateOpenWarning: DuplicateOpenWarning | null;
  lateOpenPrompt: LateOpenPrompt | null;
  autoMissedNotice: AutoMissedNotice | null;
  longOpenDrawers: DrawerId[];

  initializeGateway: () => () => void;
  openDrawer: (drawer: DrawerId) => Promise<void>;
  closeDrawer: (drawer: DrawerId) => Promise<void>;
  testDrawer: (drawer: DrawerId) => Promise<void>;
  simulateSensorNoise: (drawer: DrawerId) => Promise<void>;
  triggerLongOpenReminder: (drawer: DrawerId) => Promise<void>;
  startAlarm: (moment: ActiveAlarmMoment) => Promise<void>;
  markReminderSent: (nowMs: number) => void;
  snoozeAlarm: (minutes?: number) => Promise<void>;
  stopAlarm: () => Promise<void>;
  syncScheduleWithBox: () => Promise<void>;
  switchConnection: (mode: 'mock' | 'http', host?: string) => void;
  pingDevice: () => Promise<{
    ok: boolean;
    latencyMs: number;
    message: string;
    rssi?: number;
  }>;
  toggleWifi: () => void;

  dismissDuplicateWarning: () => void;
  resolveLateOpenPrompt: (confirmTake: boolean) => Promise<void>;
  setAutoMissedNotice: (notice: AutoMissedNotice | null) => void;
  setLongOpenDrawers: (drawers: DrawerId[]) => void;
}

let gateway: DeviceGateway = getDeviceGateway();
let activeGatewayCleanup: (() => void) | null = null;

export const useDeviceStore = create<DeviceState>((set, get) => ({
  status: gateway.status$.getValue(),
  lastEvent: gateway.events$.getValue(),
  activeAlarm: null,
  earlyDoseByDrawer: {},
  snoozedUntil: {},
  duplicateOpenWarning: null,
  lateOpenPrompt: null,
  autoMissedNotice: null,
  longOpenDrawers: [],

  initializeGateway: () => {
    if (activeGatewayCleanup) {
      activeGatewayCleanup();
      activeGatewayCleanup = null;
    }

    const settingsState = useSettingsStore.getState();
    if (settingsState.deviceMode === 'http') {
      gateway = switchDeviceGateway('http', settingsState.esp32Host);
    }

    let lastHandledEvent: DeviceEvent | null = gateway.events$.getValue();

    const unsubStatus = gateway.status$.subscribe((status) => {
      set({ status });
    });

    const unsubEvents = gateway.events$.subscribe((event) => {
      if (!event || event === lastHandledEvent) return;
      lastHandledEvent = event;
      set({ lastEvent: event });

      const medStore = useMedicationStore.getState();
      const settings = useSettingsStore.getState();
      const now = settings.getNow();

      switch (event.type) {
        case 'ALARM_STARTED': {
          medStore.logSystemEvent({
            type: 'ALERTA_INICIADO',
            drawer: event.drawers[0],
            description: `Alarme iniciado para gaveta(s): ${event.drawers.join(', ')}.`,
            timestamp: event.at,
          });
          break;
        }

        case 'DRAWER_OPENED': {
          const med = medStore.medications.find(
            (m) => !m.archivedAt && m.drawer === event.drawer
          );
          medStore.logSystemEvent({
            type: 'GAVETA_ABERTA',
            medicationId: med?.id,
            drawer: event.drawer,
            description: `Gaveta ${event.drawer} aberta (${med?.name || 'livre'}) durante alerta.`,
            timestamp: event.at,
          });
          break;
        }

        case 'DRAWER_CLOSED': {
          const med = medStore.medications.find(
            (m) => !m.archivedAt && m.drawer === event.drawer
          );
          medStore.logSystemEvent({
            type: 'GAVETA_FECHADA',
            medicationId: med?.id,
            drawer: event.drawer,
            description: `Gaveta ${event.drawer} fechada.`,
            timestamp: event.at,
          });

          // Limpa aviso de repetição ou de gaveta aberta há muito tempo se aplicável
          const curDup = get().duplicateOpenWarning;
          if (curDup && curDup.drawer === event.drawer) {
            set({ duplicateOpenWarning: null });
          }
          set((s) => ({
            longOpenDrawers: s.longOpenDrawers.filter((d) => d !== event.drawer),
          }));

          // Se fechou após abertura autorizada (ABERTA_PARA_TOMADA), registra tomada automaticamente (Seção 6.2 passo 3)
          if (event.completedDose && med) {
            const active = get().activeAlarm;
            const earlyScheduledFor = get().earlyDoseByDrawer[event.drawer];
            const scheduledFor =
              earlyScheduledFor ||
              (active ? `${active.date}T${active.time}:00` : null);

            if (scheduledFor) {
              medStore.recordDoseTaken(med.id, scheduledFor, 'caixa', undefined, {
                drawerOpenedAt: event.openedAt,
                drawerClosedAt: event.at,
              });
              hapticService.success();
            }

            if (earlyScheduledFor) {
              set((s) => {
                const nextEarly = { ...s.earlyDoseByDrawer };
                delete nextEarly[event.drawer];
                return { earlyDoseByDrawer: nextEarly };
              });
            }

            // Remove apenas essa gaveta do alarme ativo (tratamento independente na polifarmácia - Seção 5)
            if (active && active.drawers.includes(event.drawer)) {
              const remainingDrawers = active.drawers.filter(
                (d) => d !== event.drawer
              );
              const remainingMedIds = active.medicationIds.filter(
                (id) => id !== med.id
              );
              if (remainingDrawers.length === 0) {
                set({ activeAlarm: null });
              } else {
                set({
                  activeAlarm: {
                    ...active,
                    drawers: remainingDrawers,
                    medicationIds: remainingMedIds,
                  },
                });
              }
            }
          }
          break;
        }

        case 'WRONG_DRAWER': {
          const med = medStore.medications.find(
            (m) => !m.archivedAt && m.drawer === event.drawer
          );
          medStore.logSystemEvent({
            type: 'ABERTURA_FORA_DE_HORARIO',
            medicationId: med?.id,
            drawer: event.drawer,
            description: `Gaveta ${event.drawer} aberta por engano durante alarme (esperado: ${event.expected.join(', ')}).`,
            timestamp: event.at,
          });
          hapticService.error();
          break;
        }

        case 'OUT_OF_SCHEDULE_OPEN': {
          const med = medStore.medications.find(
            (m) => !m.archivedAt && !m.paused && m.drawer === event.drawer
          );

          if (!med) {
            medStore.logSystemEvent({
              type: 'ABERTURA_FORA_DE_HORARIO',
              drawer: event.drawer,
              description: `Gaveta ${event.drawer} (livre) aberta fora de horário.`,
              timestamp: event.at,
            });
            break;
          }

          const classification = classifyOutOfScheduleDrawerOpen(
            med,
            medStore.events,
            now,
            settings.toleranceMinutes
          );

          if (classification.kind === 'ANTECIPADA') {
            set((s) => ({
              earlyDoseByDrawer: {
                ...s.earlyDoseByDrawer,
                [event.drawer]: classification.scheduledFor,
              },
            }));
            gateway.acceptEarlyDose?.(event.drawer);
            medStore.logSystemEvent({
              type: 'GAVETA_ABERTA',
              medicationId: med.id,
              drawer: event.drawer,
              description: `Abertura antecipada de ${med.name} para dose das ${classification.time}.`,
              timestamp: event.at,
            });
          } else if (classification.kind === 'REPETICAO_INDEVIDA') {
            gateway.triggerDuplicateWarning?.(event.drawer);
            const msg = `Você já tomou este remédio (${med.name}) às ${classification.timeStr}.`;
            medStore.logSystemEvent({
              type: 'REPETICAO_INDEVIDA',
              medicationId: med.id,
              drawer: event.drawer,
              description: msg,
              timestamp: event.at,
            });
            settings.addCaregiverNotification(
              'repeticao_indevida',
              msg,
              med.name
            );
            set({
              duplicateOpenWarning: {
                drawer: event.drawer,
                medicationName: med.name,
                lastTakenTime: classification.timeStr,
              },
            });
            hapticService.error();
            if (settings.voiceInstructions) {
              speechService.speak(`Atenção! ${msg} Feche a gaveta ${event.drawer}.`);
            }
          } else if (classification.kind === 'POS_TOLERANCIA') {
            medStore.logSystemEvent({
              type: 'GAVETA_ABERTA',
              medicationId: med.id,
              drawer: event.drawer,
              description: `Gaveta ${event.drawer} (${med.name}) aberta após janela de tolerância da dose das ${classification.time}.`,
              timestamp: event.at,
            });
            set({
              lateOpenPrompt: {
                medicationId: med.id,
                medicationName: med.name,
                drawer: event.drawer,
                scheduledFor: classification.scheduledFor,
                time: classification.time,
              },
            });
          } else {
            medStore.logSystemEvent({
              type: 'ABERTURA_FORA_DE_HORARIO',
              medicationId: med.id,
              drawer: event.drawer,
              description: `Gaveta ${event.drawer} (${med.name}) aberta fora de horário sem alterar o estoque.`,
              timestamp: event.at,
            });
          }
          break;
        }

        case 'BOX_OFFLINE': {
          medStore.logSystemEvent({
            type: 'CAIXA_OFFLINE',
            description: 'Caixa AMAZCARE ficou offline (perda de comunicação Wi-Fi / heartbeat).',
            timestamp: event.at,
          });
          break;
        }

        case 'BOX_ONLINE': {
          medStore.logSystemEvent({
            type: 'CAIXA_ONLINE',
            description: 'Caixa AMAZCARE conectou e sincronizou estados das gavetas.',
            timestamp: event.at,
          });
          break;
        }

        case 'SENSOR_NOISE_IGNORED': {
          // Ruído < 200ms filtrado pelo debounce sem gerar registro falso (Seção 14.8)
          break;
        }
      }
    });

    const cleanup = () => {
      unsubStatus();
      unsubEvents();
    };
    activeGatewayCleanup = cleanup;
    return cleanup;
  },

  openDrawer: async (drawer) => {
    await gateway.openDrawer(drawer);
  },

  closeDrawer: async (drawer) => {
    await gateway.closeDrawer(drawer);
  },

  testDrawer: async (drawer) => {
    await gateway.testDrawer(drawer);
  },

  simulateSensorNoise: async (drawer) => {
    await gateway.simulateSensorNoise?.(drawer);
  },

  triggerLongOpenReminder: async (drawer) => {
    await gateway.triggerLongOpenReminder?.(drawer);
  },

  startAlarm: async (moment) => {
    const nowMs = useSettingsStore.getState().getNow().getTime();
    set({
      activeAlarm: {
        ...moment,
        startedAtMs: moment.startedAtMs ?? nowMs,
        lastReminderAtMs: moment.lastReminderAtMs ?? nowMs,
      },
    });
    await gateway.triggerAlarm(moment.drawers);
  },

  markReminderSent: (nowMs) => {
    set((s) =>
      s.activeAlarm
        ? { activeAlarm: { ...s.activeAlarm, lastReminderAtMs: nowMs } }
        : s
    );
  },

  snoozeAlarm: async (minutes = 10) => {
    const active = get().activeAlarm;
    if (!active) return;
    const nowMs = useSettingsStore.getState().getNow().getTime();
    const key = `${active.date} ${active.time}`;
    set((s) => ({
      activeAlarm: null,
      snoozedUntil: {
        ...s.snoozedUntil,
        [key]: nowMs + minutes * 60000,
      },
    }));
    await gateway.stopAlarm();
  },

  stopAlarm: async () => {
    set({ activeAlarm: null });
    await gateway.stopAlarm();
  },

  syncScheduleWithBox: async () => {
    const meds = useMedicationStore.getState().medications;
    await gateway.syncSchedule(meds);
  },

  switchConnection: (mode, host) => {
    const finalHost = host || useSettingsStore.getState().esp32Host;
    useSettingsStore.getState().setDeviceConnection({ mode, host: finalHost });
    if (activeGatewayCleanup) {
      activeGatewayCleanup();
      activeGatewayCleanup = null;
    }
    gateway = switchDeviceGateway(mode, finalHost);
    set({
      status: gateway.status$.getValue(),
      lastEvent: gateway.events$.getValue(),
      activeAlarm: null,
    });
    // Reassina no novo gateway com as mesmas regras de eventos
    get().initializeGateway();
    get().syncScheduleWithBox();
  },

  pingDevice: async () => {
    if (gateway.ping) {
      return gateway.ping();
    }
    return {
      ok: gateway.status$.getValue().online,
      latencyMs: 1,
      message: 'Simulador (Mock) ativo localmente.',
    };
  },

  toggleWifi: () => {
    if (gateway.toggleWifi) {
      gateway.toggleWifi();
    }
  },

  dismissDuplicateWarning: () => set({ duplicateOpenWarning: null }),

  resolveLateOpenPrompt: async (confirmTake) => {
    const prompt = get().lateOpenPrompt;
    set({ lateOpenPrompt: null });
    if (!prompt) return;
    if (confirmTake) {
      await useMedicationStore
        .getState()
        .recordDoseTaken(prompt.medicationId, prompt.scheduledFor, 'caixa');
      hapticService.success();
    }
  },

  setAutoMissedNotice: (notice) => set({ autoMissedNotice: notice }),

  setLongOpenDrawers: (drawers) => set({ longOpenDrawers: drawers }),
}));
