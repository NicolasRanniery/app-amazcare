import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CaregiverNotification } from '../domain/types';

export type TextScalePreference = 'normal' | 'large' | 'extra';
export type DeviceConnectionMode = 'mock' | 'http';

interface SettingsState {
  textScale: TextScalePreference;
  highContrast: boolean;
  voiceInstructions: boolean;
  toleranceMinutes: number;
  reminderIntervalMinutes: number;
  defaultAdvanceMinutes: number;
  simulatedClockOffsetMs: number;
  deviceMode: DeviceConnectionMode;
  esp32Host: string;

  // Notificações opcionais para cuidador (Seção 11)
  caregiverEnabled: boolean;
  caregiverName: string;
  caregiverContact: string;
  caregiverNotifications: CaregiverNotification[];

  setTextScale: (scale: TextScalePreference) => void;
  setHighContrast: (enabled: boolean) => void;
  setVoiceInstructions: (enabled: boolean) => void;
  setToleranceMinutes: (minutes: number) => void;
  setReminderIntervalMinutes: (minutes: number) => void;
  setDefaultAdvanceMinutes: (minutes: number) => void;
  setDeviceConnection: (config: {
    mode?: DeviceConnectionMode;
    host?: string;
  }) => void;
  setCaregiverConfig: (config: {
    enabled?: boolean;
    name?: string;
    contact?: string;
  }) => void;
  addCaregiverNotification: (
    type: CaregiverNotification['type'],
    message: string,
    medicationName?: string
  ) => void;
  clearCaregiverNotifications: () => void;

  advanceClock: (milliseconds: number) => void;
  resetClock: () => void;
  getNow: () => Date;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      textScale: 'normal',
      highContrast: false,
      voiceInstructions: true,
      toleranceMinutes: 60,
      reminderIntervalMinutes: 10,
      defaultAdvanceMinutes: 15,
      simulatedClockOffsetMs: 0,
      deviceMode:
        process.env.EXPO_PUBLIC_DEVICE_MODE === 'http' ? 'http' : 'mock',
      esp32Host: process.env.EXPO_PUBLIC_ESP32_HOST || 'http://amazcare.local',

      caregiverEnabled: false,
      caregiverName: '',
      caregiverContact: '',
      caregiverNotifications: [],

      setTextScale: (scale) => set({ textScale: scale }),
      setHighContrast: (enabled) => set({ highContrast: enabled }),
      setVoiceInstructions: (enabled) => set({ voiceInstructions: enabled }),
      setToleranceMinutes: (minutes) =>
        set({ toleranceMinutes: Math.max(5, minutes) }),
      setReminderIntervalMinutes: (minutes) =>
        set({ reminderIntervalMinutes: Math.max(1, minutes) }),
      setDefaultAdvanceMinutes: (minutes) =>
        set({ defaultAdvanceMinutes: Math.max(0, minutes) }),
      setDeviceConnection: (config) =>
        set((state) => ({
          deviceMode: config.mode ?? state.deviceMode,
          esp32Host: config.host ?? state.esp32Host,
        })),
      setCaregiverConfig: (config) =>
        set((state) => ({
          caregiverEnabled: config.enabled ?? state.caregiverEnabled,
          caregiverName: config.name ?? state.caregiverName,
          caregiverContact: config.contact ?? state.caregiverContact,
        })),
      addCaregiverNotification: (type, message, medicationName) => {
        const state = get();
        if (!state.caregiverEnabled) return;
        const entry: CaregiverNotification = {
          id: `cg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type,
          timestamp: new Date(Date.now() + state.simulatedClockOffsetMs).toISOString(),
          message,
          medicationName,
        };
        set((s) => ({
          caregiverNotifications: [entry, ...s.caregiverNotifications].slice(0, 50),
        }));
      },
      clearCaregiverNotifications: () => set({ caregiverNotifications: [] }),

      advanceClock: (ms) =>
        set((state) => ({
          simulatedClockOffsetMs: state.simulatedClockOffsetMs + ms,
        })),
      resetClock: () => set({ simulatedClockOffsetMs: 0 }),
      getNow: () => {
        const offset = get().simulatedClockOffsetMs;
        return new Date(Date.now() + offset);
      },
    }),
    {
      name: 'amazcare-settings-v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        textScale: state.textScale,
        highContrast: state.highContrast,
        voiceInstructions: state.voiceInstructions,
        toleranceMinutes: state.toleranceMinutes,
        reminderIntervalMinutes: state.reminderIntervalMinutes,
        defaultAdvanceMinutes: state.defaultAdvanceMinutes,
        deviceMode: state.deviceMode,
        esp32Host: state.esp32Host,
        caregiverEnabled: state.caregiverEnabled,
        caregiverName: state.caregiverName,
        caregiverContact: state.caregiverContact,
        caregiverNotifications: state.caregiverNotifications,
      }),
    }
  )
);
