import React from 'react';
import { Stack, useRouter } from 'expo-router';
export { ErrorBoundary } from 'expo-router';
import { useFonts } from 'expo-font';
import {
  AtkinsonHyperlegible_400Regular,
  AtkinsonHyperlegible_700Bold,
} from '@expo-google-fonts/atkinson-hyperlegible';
import { StatusBar } from 'expo-status-bar';
import { View, Text, ActivityIndicator } from 'react-native';
import { useDeviceStore } from '../src/store/useDeviceStore';
import { useSettingsStore } from '../src/store/useSettingsStore';
import { useMedicationStore } from '../src/store/useMedicationStore';
import { useAppTheme } from '../src/theme/useAppTheme';
import { notificationService } from '../src/services/notificationService';
import { speechService } from '../src/services/speechService';
import { hapticService } from '../src/services/hapticService';
import { generateDailyDoses, groupDosesByMoment } from '../src/domain/schedule';
import { calculateDoseStatus, formatDateISO } from '../src/domain/status';
import { DrawerId } from '../src/domain/types';

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    AtkinsonHyperlegible_400Regular,
    AtkinsonHyperlegible_700Bold,
  });

  const router = useRouter();
  const initializeGateway = useDeviceStore((s) => s.initializeGateway);
  const activeAlarm = useDeviceStore((s) => s.activeAlarm);
  const deviceStatus = useDeviceStore((s) => s.status);
  const snoozedUntil = useDeviceStore((s) => s.snoozedUntil);
  const startAlarm = useDeviceStore((s) => s.startAlarm);
  const stopAlarm = useDeviceStore((s) => s.stopAlarm);
  const markReminderSent = useDeviceStore((s) => s.markReminderSent);
  const syncScheduleWithBox = useDeviceStore((s) => s.syncScheduleWithBox);
  const setAutoMissedNotice = useDeviceStore((s) => s.setAutoMissedNotice);
  const setLongOpenDrawers = useDeviceStore((s) => s.setLongOpenDrawers);
  const triggerLongOpenReminder = useDeviceStore((s) => s.triggerLongOpenReminder);

  const getNow = useSettingsStore((s) => s.getNow);
  const toleranceMinutes = useSettingsStore((s) => s.toleranceMinutes);
  const reminderIntervalMinutes = useSettingsStore(
    (s) => s.reminderIntervalMinutes
  );
  const voiceInstructions = useSettingsStore((s) => s.voiceInstructions);
  const medications = useMedicationStore((s) => s.medications);
  const events = useMedicationStore((s) => s.events);
  const recordDoseMissed = useMedicationStore((s) => s.recordDoseMissed);
  const { colors } = useAppTheme();

  // Inicializa comunicação com o gateway (Mock ou HTTP)
  React.useEffect(() => {
    const cleanup = initializeGateway();
    notificationService.requestPermissions();
    return () => cleanup();
  }, [initializeGateway]);

  // Sincroniza agenda sempre que medicamentos mudarem (Seção 4 passo 5)
  React.useEffect(() => {
    syncScheduleWithBox();
  }, [medications, syncScheduleWithBox]);

  // Loop de monitoramento de horários derivado do relógio
  React.useEffect(() => {
    const checkSchedule = () => {
      const now = getNow();
      const nowMs = now.getTime();
      const todayStr = formatDateISO(now);
      const daily = generateDailyDoses(medications, todayStr);

      const scheduledDoses = daily.map((d) => {
        const medTol = d.medication.toleranceMinutes ?? toleranceMinutes;
        const { status, autoMissed } = calculateDoseStatus(
          {
            medicationId: d.medication.id,
            date: d.date,
            time: d.time,
            scheduledFor: d.scheduledFor,
          },
          events,
          {
            now,
            toleranceMinutes: medTol,
          }
        );

        // Se ultrapassou a tolerância sem registro prévio, persiste DOSE_ESQUECIDA (Seção 7.5)
        if (autoMissed) {
          recordDoseMissed(d.medication.id, d.scheduledFor, 'app');
          setAutoMissedNotice({
            medicationName: d.medication.name,
            time: d.time,
            drawer: d.medication.drawer,
          });
          if (
            activeAlarm &&
            activeAlarm.date === d.date &&
            activeAlarm.time === d.time
          ) {
            stopAlarm();
          }
        }

        return {
          ...d,
          status,
        };
      });

      const moments = groupDosesByMoment(scheduledDoses);

      // 1. Procura momento com dose atrasada ou na hora que ainda não foi disparado
      if (!activeAlarm) {
        for (const moment of moments) {
          const momentKey = `${moment.date} ${moment.time}`;
          const snoozeTarget = snoozedUntil[momentKey] || 0;
          if (nowMs < snoozeTarget) {
            continue;
          }

          const hasDueDose = moment.doses.some(
            (d) => d.status === 'atrasada' || d.status === 'andamento'
          );

          if (hasDueDose) {
            const medNames = moment.doses.map((d) => d.medication.name).join(', ');
            startAlarm({
              time: moment.time,
              date: moment.date,
              drawers: moment.drawers,
              medicationIds: moment.doses.map((d) => d.medication.id),
              startedAtMs: nowMs,
              lastReminderAtMs: nowMs,
            });

            // Dispara alertas sensoriais
            hapticService.alarm();
            if (voiceInstructions) {
              speechService.speak(
                `Atenção. Hora do remédio: ${medNames}. Por favor, abra a gaveta indicada na caixa.`
              );
            }

            // Abre a tela de alarme
            router.push('/alerta');
            break;
          }
        }
      } else {
        // 2. Repete lembrete a cada N minutos enquanto gaveta permanecer em ALERTANDO (Seção 7.5)
        const anyAlerting = activeAlarm.drawers.some(
          (d) => deviceStatus.drawers[d]?.workflowState === 'ALERTANDO'
        );
        const lastRem = activeAlarm.lastReminderAtMs ?? activeAlarm.startedAtMs ?? nowMs;
        if (anyAlerting && nowMs - lastRem >= reminderIntervalMinutes * 60000) {
          markReminderSent(nowMs);
          hapticService.alarm();
          if (voiceInstructions) {
            const activeMedsNames = medications
              .filter((m) => activeAlarm.medicationIds.includes(m.id))
              .map((m) => m.name)
              .join(', ');
            speechService.speak(
              `Lembrete: ainda não detectamos abertura da gaveta para ${activeMedsNames}.`
            );
          }
        }
      }

      // 3. Verifica gavetas abertas por muito tempo (> 5 minutos) (Seção 6.3)
      const longOpenList: DrawerId[] = [];
      for (const id of [1, 2, 3, 4, 5, 6] as DrawerId[]) {
        const hw = deviceStatus.drawers[id];
        if (hw?.open && hw.openedAt) {
          const openDurationMs = nowMs - new Date(hw.openedAt).getTime();
          if (openDurationMs >= 5 * 60000) {
            longOpenList.push(id);
          }
        }
      }
      const prevLongOpen = useDeviceStore.getState().longOpenDrawers;
      if (
        longOpenList.length !== prevLongOpen.length ||
        longOpenList.some((d, i) => d !== prevLongOpen[i])
      ) {
        setLongOpenDrawers(longOpenList);
        if (longOpenList.length > prevLongOpen.length) {
          const newlyLong = longOpenList.find((d) => !prevLongOpen.includes(d));
          if (newlyLong) {
            triggerLongOpenReminder(newlyLong);
          }
        }
      }
    };

    const interval = setInterval(checkSchedule, 1000);
    return () => clearInterval(interval);
  }, [
    getNow,
    medications,
    events,
    activeAlarm,
    deviceStatus.drawers,
    snoozedUntil,
    toleranceMinutes,
    reminderIntervalMinutes,
    voiceInstructions,
    startAlarm,
    stopAlarm,
    markReminderSent,
    recordDoseMissed,
    setAutoMissedNotice,
    setLongOpenDrawers,
    triggerLongOpenReminder,
    router,
  ]);

  if (!fontsLoaded) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: colors.bgCanvas,
        }}
      >
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ marginTop: 12, fontSize: 18, color: colors.textPrimary }}>
          Carregando AMAZCARE...
        </Text>
      </View>
    );
  }

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bgCanvas },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="alerta"
          options={{
            headerShown: false,
            presentation: 'fullScreenModal',
          }}
        />
        <Stack.Screen name="ajustes" options={{ headerShown: false }} />
        <Stack.Screen
          name="ajustes/demonstracao"
          options={{ headerShown: false }}
        />
        <Stack.Screen name="remedio/novo" options={{ headerShown: false }} />
        <Stack.Screen name="remedio/[id]" options={{ headerShown: false }} />
      </Stack>
    </>
  );
}
