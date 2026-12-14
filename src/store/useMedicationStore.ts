import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Medication,
  DoseEvent,
  DrawerId,
  SystemEvent,
  SystemEventType,
} from '../domain/types';
import {
  decrementStockOnDoseTaken,
  replenishStock,
  calibrateStock,
  calculateStockEstimate,
} from '../domain/stock';
import { isTreatmentFinished } from '../domain/schedule';
import { formatDateISO } from '../domain/status';
import { useSettingsStore } from './useSettingsStore';
import { notificationService } from '../services/notificationService';

interface MedicationState {
  medications: Medication[];
  events: DoseEvent[];
  systemEvents: SystemEvent[];
  lastLowStockAlertDate: Record<string, string>;

  addMedication: (
    med: Omit<Medication, 'id'> & { id?: string }
  ) => Promise<string>;
  updateMedication: (med: Medication) => Promise<void>;
  togglePauseMedication: (id: string) => Promise<void>;
  archiveMedication: (id: string) => Promise<void>;
  deleteMedication: (id: string) => Promise<void>;

  logSystemEvent: (params: {
    type: SystemEventType;
    description: string;
    medicationId?: string;
    drawer?: DrawerId;
    timestamp?: string;
  }) => void;

  recordDoseTaken: (
    medicationId: string,
    scheduledFor: string,
    source?: 'caixa' | 'app',
    amountTaken?: number,
    timestamps?: { drawerOpenedAt?: string; drawerClosedAt?: string }
  ) => Promise<void>;

  recordDoseMissed: (
    medicationId: string,
    scheduledFor: string,
    source?: 'caixa' | 'app'
  ) => Promise<void>;

  addStockUnits: (medicationId: string, units: number) => Promise<void>;
  setExactStock: (medicationId: string, units: number) => Promise<void>;

  resetDemoData: () => void;
}

export function getDemoMedications(): Medication[] {
  return [
    {
      id: 'med-1',
      name: 'Medicamento A',
      strength: '500 mg',
      dose: { amount: 1, unit: 'comprimido' },
      times: ['08:00'],
      scheduleMode: 'fixed',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startDate: '2026-01-01',
      endDate: null,
      drawer: 1,
      notes: 'Tomar com um copo cheio de água.',
      toleranceMinutes: 60,
      advanceWindowMinutes: 15,
      paused: false,
      stock: {
        estimated: 28,
        minAlert: 6,
        updatedAt: '2026-11-20T08:00:00.000Z',
      },
    },
    {
      id: 'med-4',
      name: 'Medicamento D',
      strength: '25 mg',
      dose: { amount: 1, unit: 'comprimido' },
      times: ['08:00'],
      scheduleMode: 'fixed',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startDate: '2026-01-01',
      endDate: null,
      drawer: 4,
      notes: 'Tomar junto com o café da manhã.',
      toleranceMinutes: 60,
      advanceWindowMinutes: 15,
      paused: false,
      stock: {
        estimated: 14,
        minAlert: 4,
        updatedAt: '2026-11-20T08:00:00.000Z',
      },
    },
    {
      id: 'med-2',
      name: 'Medicamento B',
      strength: '50 mg',
      dose: { amount: 1, unit: 'comprimido' },
      times: ['12:00'],
      scheduleMode: 'fixed',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startDate: '2026-01-01',
      endDate: null,
      drawer: 2,
      notes: 'Tomar logo após o almoço.',
      toleranceMinutes: 60,
      advanceWindowMinutes: 15,
      paused: false,
      stock: {
        estimated: 5,
        minAlert: 5, // Estoque baixo para demonstração!
        updatedAt: '2026-11-20T12:00:00.000Z',
      },
    },
    {
      id: 'med-3',
      name: 'Medicamento C',
      strength: '100 mg',
      dose: { amount: 1, unit: 'comprimido' },
      times: ['20:00'],
      scheduleMode: 'fixed',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startDate: '2026-01-01',
      endDate: null,
      drawer: 3,
      notes: 'Evitar alimentos pesados antes.',
      toleranceMinutes: 60,
      advanceWindowMinutes: 15,
      paused: false,
      stock: {
        estimated: 20,
        minAlert: 4,
        updatedAt: '2026-11-20T20:00:00.000Z',
      },
    },
  ];
}

export function getDemoEvents(): DoseEvent[] {
  const events: DoseEvent[] = [];
  const baseDate = new Date();

  // Gera 6 dias de histórico para o gráfico de adesão
  for (let k = 1; k <= 6; k++) {
    const day = new Date(baseDate.getTime() - k * 86400000);
    const dayStr = day.toISOString().slice(0, 10);

    events.push({
      id: `seed-${k}-1`,
      medicationId: 'med-1',
      scheduledFor: `${dayStr}T08:00:00`,
      status: 'registrada',
      takenAt: `${dayStr}T08:05:00`,
      source: 'caixa',
    });

    events.push({
      id: `seed-${k}-4`,
      medicationId: 'med-4',
      scheduledFor: `${dayStr}T08:00:00`,
      status: 'registrada',
      takenAt: `${dayStr}T08:06:00`,
      source: 'caixa',
    });

    // 1 dia esquecido para demonstração real de adesão < 100%
    const isMissed = k === 3;
    events.push({
      id: `seed-${k}-2`,
      medicationId: 'med-2',
      scheduledFor: `${dayStr}T12:00:00`,
      status: isMissed ? 'esquecida' : 'registrada',
      takenAt: isMissed ? undefined : `${dayStr}T12:10:00`,
      source: 'caixa',
    });

    events.push({
      id: `seed-${k}-3`,
      medicationId: 'med-3',
      scheduledFor: `${dayStr}T20:00:00`,
      status: 'registrada',
      takenAt: `${dayStr}T20:02:00`,
      source: 'caixa',
    });
  }

  return events;
}

function getDemoSystemEvents(): SystemEvent[] {
  const now = new Date();
  return [
    {
      id: 'sys-seed-1',
      type: 'CAIXA_ONLINE',
      timestamp: new Date(now.getTime() - 3600 * 1000).toISOString(),
      description: 'Caixa AMAZCARE conectada ao Wi-Fi e sincronizada.',
    },
    {
      id: 'sys-seed-2',
      type: 'ESTOQUE_BAIXO',
      timestamp: new Date(now.getTime() - 1800 * 1000).toISOString(),
      medicationId: 'med-2',
      drawer: 2,
      description: 'Restam 5 dias de Medicamento B. Compre/reponha.',
    },
  ];
}

export const useMedicationStore = create<MedicationState>()(
  persist(
    (set, get) => ({
      medications: getDemoMedications(),
      events: getDemoEvents(),
      systemEvents: getDemoSystemEvents(),
      lastLowStockAlertDate: {},

      logSystemEvent: ({ type, description, medicationId, drawer, timestamp }) => {
        const now = useSettingsStore.getState().getNow();
        const entry: SystemEvent = {
          id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type,
          timestamp: timestamp || now.toISOString(),
          medicationId,
          drawer,
          description,
        };
        set((state) => ({
          systemEvents: [entry, ...state.systemEvents].slice(0, 200),
        }));
      },

      addMedication: async (medData) => {
        const id = medData.id || `med-${Date.now()}`;
        const newMed: Medication = {
          ...medData,
          id,
        };
        set((state) => ({
          medications: [...state.medications, newMed],
        }));
        return id;
      },

      updateMedication: async (updated) => {
        set((state) => ({
          medications: state.medications.map((m) =>
            m.id === updated.id ? updated : m
          ),
        }));
      },

      togglePauseMedication: async (id) => {
        set((state) => ({
          medications: state.medications.map((m) =>
            m.id === id ? { ...m, paused: !m.paused } : m
          ),
        }));
      },

      archiveMedication: async (id) => {
        const now = useSettingsStore.getState().getNow();
        const nowIso = now.toISOString();
        const target = get().medications.find((m) => m.id === id);

        set((state) => ({
          medications: state.medications.map((m) =>
            m.id === id ? { ...m, archivedAt: nowIso } : m
          ),
        }));

        if (target) {
          get().logSystemEvent({
            type: 'ROTINA_FINALIZADA',
            medicationId: target.id,
            drawer: target.drawer,
            description: `Tratamento de ${target.name} finalizado e Gaveta ${target.drawer} liberada.`,
            timestamp: nowIso,
          });
        }
      },

      deleteMedication: async (id) => {
        set((state) => ({
          medications: state.medications.filter((m) => m.id !== id),
        }));
      },

      recordDoseTaken: async (
        medicationId,
        scheduledFor,
        source = 'app',
        amountTaken,
        timestamps
      ) => {
        const now = useSettingsStore.getState().getNow();
        const nowIso = now.toISOString();
        const todayStr = formatDateISO(now);
        let updatedTargetMed: Medication | undefined;
        let updatedEventsList: DoseEvent[] = [];

        set((state) => {
          // Decrementa estoque
          const updatedMeds = state.medications.map((m) => {
            if (m.id === medicationId) {
              updatedTargetMed = decrementStockOnDoseTaken(m, nowIso, amountTaken);
              return updatedTargetMed;
            }
            return m;
          });

          // Registra ou atualiza evento
          const existingIndex = state.events.findIndex(
            (ev) =>
              ev.medicationId === medicationId &&
              ev.scheduledFor === scheduledFor
          );

          updatedEventsList = [...state.events];
          if (existingIndex >= 0) {
            updatedEventsList[existingIndex] = {
              ...updatedEventsList[existingIndex],
              status: 'registrada',
              takenAt: nowIso,
              source,
              drawerOpenedAt:
                timestamps?.drawerOpenedAt ??
                updatedEventsList[existingIndex].drawerOpenedAt,
              drawerClosedAt:
                timestamps?.drawerClosedAt ??
                updatedEventsList[existingIndex].drawerClosedAt,
            };
          } else {
            updatedEventsList.push({
              id: `ev-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              medicationId,
              scheduledFor,
              status: 'registrada',
              takenAt: nowIso,
              source,
              drawerOpenedAt: timestamps?.drawerOpenedAt,
              drawerClosedAt: timestamps?.drawerClosedAt,
            });
          }

          return {
            medications: updatedMeds,
            events: updatedEventsList,
          };
        });

        if (updatedTargetMed) {
          get().logSystemEvent({
            type: 'DOSE_TOMADA',
            medicationId: updatedTargetMed.id,
            drawer: updatedTargetMed.drawer,
            description: `Dose de ${updatedTargetMed.name} (${scheduledFor.slice(11, 16)}) registrada via ${source}.`,
            timestamp: nowIso,
          });

          // Verificação de estoque baixo (Seção 8 — máximo 1 alerta por dia até reposição)
          const estimate = calculateStockEstimate(updatedTargetMed);
          if (estimate.status !== 'ok') {
            const lastDate = get().lastLowStockAlertDate[updatedTargetMed.id];
            if (lastDate !== todayStr) {
              set((s) => ({
                lastLowStockAlertDate: {
                  ...s.lastLowStockAlertDate,
                  [updatedTargetMed!.id]: todayStr,
                },
              }));
              get().logSystemEvent({
                type: 'ESTOQUE_BAIXO',
                medicationId: updatedTargetMed.id,
                drawer: updatedTargetMed.drawer,
                description: estimate.displayMessage,
                timestamp: nowIso,
              });
              useSettingsStore
                .getState()
                .addCaregiverNotification(
                  'estoque_baixo',
                  estimate.displayMessage,
                  updatedTargetMed.name
                );
              notificationService.scheduleDoseNotification(
                'AMAZCARE: Aviso de Estoque',
                estimate.displayMessage,
                new Date(Date.now() + 2000),
                `stock-${updatedTargetMed.id}-${todayStr}`
              );
            }
          }

          // Verificação de fim de rotina (Seção 7.6)
          if (isTreatmentFinished(updatedTargetMed, todayStr, updatedEventsList)) {
            const alreadyLogged = get().systemEvents.some(
              (ev) =>
                ev.type === 'ROTINA_FINALIZADA' &&
                ev.medicationId === updatedTargetMed!.id &&
                ev.timestamp.slice(0, 10) === todayStr
            );
            if (!alreadyLogged) {
              get().logSystemEvent({
                type: 'ROTINA_FINALIZADA',
                medicationId: updatedTargetMed.id,
                drawer: updatedTargetMed.drawer,
                description: `Última dose de ${updatedTargetMed.name} concluída. Considere arquivar e liberar a Gaveta ${updatedTargetMed.drawer}.`,
                timestamp: nowIso,
              });
            }
          }
        }
      },

      recordDoseMissed: async (
        medicationId,
        scheduledFor,
        source = 'app'
      ) => {
        const now = useSettingsStore.getState().getNow();
        const nowIso = now.toISOString();
        const todayStr = formatDateISO(now);
        let updatedEventsList: DoseEvent[] = [];

        set((state) => {
          const existingIndex = state.events.findIndex(
            (ev) =>
              ev.medicationId === medicationId &&
              ev.scheduledFor === scheduledFor
          );

          updatedEventsList = [...state.events];
          if (existingIndex >= 0) {
            updatedEventsList[existingIndex] = {
              ...updatedEventsList[existingIndex],
              status: 'esquecida',
              source,
            };
          } else {
            updatedEventsList.push({
              id: `ev-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              medicationId,
              scheduledFor,
              status: 'esquecida',
              source,
            });
          }

          return { events: updatedEventsList };
        });

        const med = get().medications.find((m) => m.id === medicationId);
        if (med) {
          const desc = `Dose de ${med.name} (${scheduledFor.slice(11, 16)}) marcada como esquecida.`;
          get().logSystemEvent({
            type: 'DOSE_ESQUECIDA',
            medicationId: med.id,
            drawer: med.drawer,
            description: desc,
            timestamp: nowIso,
          });
          useSettingsStore
            .getState()
            .addCaregiverNotification('esquecimento', desc, med.name);

          if (isTreatmentFinished(med, todayStr, updatedEventsList)) {
            get().logSystemEvent({
              type: 'ROTINA_FINALIZADA',
              medicationId: med.id,
              drawer: med.drawer,
              description: `Última dose de ${med.name} encerrada. Considere liberar a Gaveta ${med.drawer}.`,
              timestamp: nowIso,
            });
          }
        }
      },

      addStockUnits: async (medicationId, units) => {
        const nowIso = useSettingsStore.getState().getNow().toISOString();
        set((state) => {
          const nextMap = { ...state.lastLowStockAlertDate };
          delete nextMap[medicationId];
          return {
            medications: state.medications.map((m) =>
              m.id === medicationId ? replenishStock(m, units, nowIso) : m
            ),
            lastLowStockAlertDate: nextMap,
          };
        });
      },

      setExactStock: async (medicationId, units) => {
        const nowIso = useSettingsStore.getState().getNow().toISOString();
        set((state) => {
          const nextMap = { ...state.lastLowStockAlertDate };
          delete nextMap[medicationId];
          return {
            medications: state.medications.map((m) =>
              m.id === medicationId ? calibrateStock(m, units, nowIso) : m
            ),
            lastLowStockAlertDate: nextMap,
          };
        });
      },

      resetDemoData: () => {
        set({
          medications: getDemoMedications(),
          events: getDemoEvents(),
          systemEvents: getDemoSystemEvents(),
          lastLowStockAlertDate: {},
        });
      },
    }),
    {
      name: 'amazcare-medications-v1',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
