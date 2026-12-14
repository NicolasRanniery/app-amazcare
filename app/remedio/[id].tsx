import React from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { HeaderWithSettings } from '../../src/components/HeaderWithSettings';
import { AccessibleButton } from '../../src/components/AccessibleButton';
import { NumberStepper } from '../../src/components/NumberStepper';
import { TimePresetPicker } from '../../src/components/TimePresetPicker';
import { BoxCabinetMap } from '../../src/components/BoxCabinetMap';
import { useMedicationStore } from '../../src/store/useMedicationStore';
import { useDeviceStore } from '../../src/store/useDeviceStore';
import { useSettingsStore } from '../../src/store/useSettingsStore';
import { useAppTheme } from '../../src/theme/useAppTheme';
import {
  computeTimesFromInterval,
  findTimeCollisions,
} from '../../src/domain/schedule';
import {
  DrawerId,
  DoseUnit,
  Medication,
  ScheduleMode,
} from '../../src/domain/types';

const WEEK_DAYS = [
  { id: 0, label: 'Dom' },
  { id: 1, label: 'Seg' },
  { id: 2, label: 'Ter' },
  { id: 3, label: 'Qua' },
  { id: 4, label: 'Qui' },
  { id: 5, label: 'Sex' },
  { id: 6, label: 'Sáb' },
];

export default function EditarRemedioScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const medications = useMedicationStore((s) => s.medications);
  const updateMedication = useMedicationStore((s) => s.updateMedication);
  const testDrawer = useDeviceStore((s) => s.testDrawer);
  const defaultTolerance = useSettingsStore((s) => s.toleranceMinutes);
  const defaultAdvance = useSettingsStore((s) => s.defaultAdvanceMinutes);
  const { colors, scaleFont, isHighContrast } = useAppTheme();

  const existingMed = medications.find((m) => m.id === id);

  const [name, setName] = React.useState(existingMed?.name || '');
  const [strength, setStrength] = React.useState(existingMed?.strength || '');
  const [doseAmount, setDoseAmount] = React.useState(
    existingMed?.dose.amount || 1
  );
  const [doseUnit, setDoseUnit] = React.useState<DoseUnit>(
    existingMed?.dose.unit || 'comprimido'
  );
  const [scheduleMode, setScheduleMode] = React.useState<ScheduleMode>(
    existingMed?.scheduleMode || 'fixed'
  );
  const [times, setTimes] = React.useState<string[]>(
    existingMed?.times || ['08:00']
  );
  const [intervalHours, setIntervalHours] = React.useState(
    existingMed?.intervalHours || 8
  );
  const [intervalStartTime, setIntervalStartTime] = React.useState(
    existingMed?.intervalStartTime || '06:00'
  );
  const [daysOfWeek, setDaysOfWeek] = React.useState<number[]>(
    existingMed?.daysOfWeek || [0, 1, 2, 3, 4, 5, 6]
  );
  const [toleranceMinutes, setToleranceMinutes] = React.useState(
    existingMed?.toleranceMinutes ?? defaultTolerance
  );
  const [advanceWindowMinutes, setAdvanceWindowMinutes] = React.useState(
    existingMed?.advanceWindowMinutes ?? defaultAdvance
  );
  const [paused, setPaused] = React.useState(!!existingMed?.paused);
  const [drawer, setDrawer] = React.useState<DrawerId>(
    existingMed?.drawer || 1
  );
  const [notes, setNotes] = React.useState(existingMed?.notes || '');
  const [errorMsg, setErrorMsg] = React.useState('');
  const [testMsg, setTestMsg] = React.useState('');

  const effectiveTimes = React.useMemo(() => {
    if (scheduleMode === 'interval') {
      return computeTimesFromInterval(intervalStartTime, intervalHours);
    }
    return [...times].sort();
  }, [scheduleMode, times, intervalHours, intervalStartTime]);

  const collisions = React.useMemo(
    () => findTimeCollisions(effectiveTimes, medications, existingMed?.id),
    [effectiveTimes, medications, existingMed?.id]
  );

  const toggleDayOfWeek = (dayId: number) => {
    if (daysOfWeek.includes(dayId)) {
      if (daysOfWeek.length > 1) {
        setDaysOfWeek(daysOfWeek.filter((d) => d !== dayId));
      }
    } else {
      setDaysOfWeek([...daysOfWeek, dayId].sort());
    }
  };

  if (!existingMed) {
    return (
      <View style={[styles.container, { backgroundColor: colors.bgCanvas }]}>
        <HeaderWithSettings showBackButton title="Medicamento não encontrado" />
        <View style={styles.notFoundCard}>
          <Text
            style={[
              styles.notFoundText,
              { color: colors.textPrimary, fontSize: scaleFont(20) },
            ]}
          >
            Este medicamento não foi localizado no sistema.
          </Text>
          <AccessibleButton
            title="Voltar para Remédios"
            onPress={() => router.replace('/(tabs)/remedios')}
            variant="primary"
          />
        </View>
      </View>
    );
  }

  // Gavetas ocupadas por outros remédios (exceto o próprio que está sendo editado)
  const occupiedDrawers = medications
    .filter((m) => !m.archivedAt && m.id !== id)
    .map((m) => m.drawer);

  const drawersMap: Record<
    DrawerId,
    { isOpen: boolean; led: any; medicationName?: string }
  > = {
    1: { isOpen: false, led: 'off' },
    2: { isOpen: false, led: 'off' },
    3: { isOpen: false, led: 'off' },
    4: { isOpen: false, led: 'off' },
    5: { isOpen: false, led: 'off' },
    6: { isOpen: false, led: 'off' },
  };

  for (const m of medications) {
    if (!m.archivedAt && drawersMap[m.drawer]) {
      drawersMap[m.drawer].medicationName = m.name;
    }
  }

  const handleSave = async () => {
    if (!name.trim() || !strength.trim()) {
      setErrorMsg('Preencha o nome e a dosagem do remédio.');
      return;
    }
    if (effectiveTimes.length === 0) {
      setErrorMsg('Selecione pelo menos um horário.');
      return;
    }

    const updated: Medication = {
      ...existingMed,
      name: name.trim(),
      strength: strength.trim(),
      dose: {
        amount: doseAmount,
        unit: doseUnit,
      },
      times: effectiveTimes,
      scheduleMode,
      intervalHours: scheduleMode === 'interval' ? intervalHours : undefined,
      intervalStartTime:
        scheduleMode === 'interval' ? intervalStartTime.trim() : undefined,
      daysOfWeek,
      toleranceMinutes,
      advanceWindowMinutes,
      paused,
      drawer,
      notes: notes.trim() || undefined,
    };

    await updateMedication(updated);
    router.replace('/(tabs)/remedios');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.bgCanvas }]}>
      <HeaderWithSettings
        showBackButton
        backTitle="Remédios"
        title={`Editar ${existingMed.name}`}
      />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {errorMsg ? (
          <View
            style={[
              styles.errorBox,
              {
                backgroundColor: colors.urgentBg,
                borderColor: colors.urgent,
                borderWidth: colors.borderWidth,
              },
            ]}
          >
            <Text
              style={[
                styles.errorText,
                { color: colors.urgent, fontSize: scaleFont(17) },
              ]}
            >
              ⚠ {errorMsg}
            </Text>
          </View>
        ) : null}

        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderWidth: colors.borderWidth,
            },
          ]}
        >
          <Text
            style={[
              styles.label,
              { color: colors.textPrimary, fontSize: scaleFont(18) },
            ]}
          >
            Nome do medicamento:
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            style={[
              styles.textInput,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
                color: colors.textPrimary,
                fontSize: scaleFont(19),
              },
            ]}
          />

          <Text
            style={[
              styles.label,
              { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 14 },
            ]}
          >
            Dosagem:
          </Text>
          <TextInput
            value={strength}
            onChangeText={setStrength}
            style={[
              styles.textInput,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
                color: colors.textPrimary,
                fontSize: scaleFont(19),
              },
            ]}
          />

          <NumberStepper
            label="Quantidade por dose:"
            value={doseAmount}
            onChange={setDoseAmount}
            min={1}
            max={10}
            unitLabel={doseUnit}
          />

          <Text
            style={[
              styles.label,
              { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 14 },
            ]}
          >
            Modo de programação:
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
            {(
              [
                { id: 'fixed', label: 'Horários fixos' },
                { id: 'interval', label: 'A cada X horas' },
              ] as Array<{ id: ScheduleMode; label: string }>
            ).map((m) => {
              const selected = scheduleMode === m.id;
              return (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => setScheduleMode(m.id)}
                  style={{
                    flex: 1,
                    minHeight: 48,
                    borderRadius: 10,
                    justifyContent: 'center',
                    alignItems: 'center',
                    backgroundColor: selected
                      ? colors.primaryBg
                      : colors.bgSurface,
                    borderColor: selected ? colors.primary : colors.borderSubtle,
                    borderWidth: selected
                      ? colors.borderWidthStrong
                      : colors.borderWidth,
                  }}
                >
                  <Text
                    style={{
                      color: selected ? colors.primary : colors.textPrimary,
                      fontWeight: '700',
                      fontSize: scaleFont(16),
                    }}
                  >
                    {m.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {scheduleMode === 'fixed' ? (
            <TimePresetPicker times={times} onChange={setTimes} />
          ) : (
            <View>
              <NumberStepper
                label="Intervalo entre doses:"
                value={intervalHours}
                onChange={setIntervalHours}
                min={2}
                max={24}
                step={2}
                unitLabel="horas"
              />
              <Text
                style={[
                  styles.label,
                  { color: colors.textPrimary, fontSize: scaleFont(17), marginTop: 8 },
                ]}
              >
                Horário inicial (HH:MM):
              </Text>
              <TextInput
                value={intervalStartTime}
                onChangeText={setIntervalStartTime}
                maxLength={5}
                style={[
                  styles.textInput,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderSubtle,
                    borderWidth: colors.borderWidth,
                    color: colors.textPrimary,
                    fontSize: scaleFont(19),
                  },
                ]}
              />
              <Text
                style={{
                  color: colors.primary,
                  fontWeight: '700',
                  fontSize: scaleFont(16),
                  marginTop: 8,
                }}
              >
                Horários gerados: {effectiveTimes.join(' · ')}
              </Text>
            </View>
          )}

          {collisions.length > 0 && (
            <View
              style={{
                backgroundColor: colors.accentGoldBg,
                borderColor: colors.accentGold,
                borderWidth: colors.borderWidth,
                borderRadius: 12,
                padding: 12,
                marginTop: 10,
              }}
            >
              <Text style={{ color: colors.accentGold, fontWeight: '800', fontSize: scaleFont(16) }}>
                ℹ Alerta conjunto com: {collisions.map((c) => `${c.medicationName} (${c.time})`).join(', ')}
              </Text>
            </View>
          )}

          <Text
            style={[
              styles.label,
              { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 14 },
            ]}
          >
            Dias da semana:
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {WEEK_DAYS.map((day) => {
              const active = daysOfWeek.includes(day.id);
              return (
                <TouchableOpacity
                  key={day.id}
                  onPress={() => toggleDayOfWeek(day.id)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 10,
                    backgroundColor: active ? colors.primary : colors.bgSurface,
                    borderColor: active ? colors.primary : colors.borderSubtle,
                    borderWidth: colors.borderWidth,
                  }}
                >
                  <Text
                    style={{
                      color: active ? '#FFFFFF' : colors.textPrimary,
                      fontWeight: '700',
                      fontSize: scaleFont(15),
                    }}
                  >
                    {day.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <NumberStepper
            label="Tolerância de atraso:"
            value={toleranceMinutes}
            onChange={setToleranceMinutes}
            min={15}
            max={180}
            step={15}
            unitLabel="minutos"
          />

          <NumberStepper
            label="Antecedência permitida:"
            value={advanceWindowMinutes}
            onChange={setAdvanceWindowMinutes}
            min={0}
            max={60}
            step={5}
            unitLabel="minutos"
          />

          <Text
            style={[
              styles.label,
              { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 14 },
            ]}
          >
            Gaveta na Caixa AMAZCARE:
          </Text>
          <BoxCabinetMap
            drawersState={drawersMap}
            selectedDrawer={drawer}
            disabledDrawers={occupiedDrawers}
            onSelectDrawer={(d) => setDrawer(d)}
          />

          <AccessibleButton
            title={`💡 Testar Gaveta ${drawer} (LED + Buzzer)`}
            onPress={async () => {
              await testDrawer(drawer);
              setTestMsg(`Teste enviado à Gaveta ${drawer}!`);
              setTimeout(() => setTestMsg(''), 3000);
            }}
            variant="secondary"
          />
          {testMsg ? (
            <Text style={{ color: colors.secondary, fontWeight: '700', textAlign: 'center', fontSize: scaleFont(15) }}>
              {testMsg}
            </Text>
          ) : null}

          <AccessibleButton
            title={paused ? '▶ Retomar Rotina (Ativo)' : '⏸ Pausar Rotina Temporariamente'}
            onPress={() => setPaused(!paused)}
            variant="outline"
          />

          <Text
            style={[
              styles.label,
              { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 14 },
            ]}
          >
            Instruções e observações:
          </Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            style={[
              styles.textInput,
              {
                minHeight: 70,
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
                color: colors.textPrimary,
                fontSize: scaleFont(19),
              },
            ]}
            multiline
          />
        </View>

        <AccessibleButton
          title="✔ Salvar alterações"
          onPress={handleSave}
          variant="success"
          size="large"
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  notFoundCard: {
    padding: 24,
    alignItems: 'center',
  },
  notFoundText: {
    marginBottom: 16,
  },
  errorBox: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  errorText: {
    fontWeight: '700',
  },
  card: {
    borderRadius: 18,
    padding: 18,
    marginBottom: 16,
  },
  label: {
    fontWeight: '700',
    marginBottom: 6,
  },
  textInput: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 56,
  },
});
