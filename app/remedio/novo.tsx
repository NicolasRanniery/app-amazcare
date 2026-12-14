import React from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { useRouter } from 'expo-router';
import { HeaderWithSettings } from '../../src/components/HeaderWithSettings';
import { AccessibleButton } from '../../src/components/AccessibleButton';
import { NumberStepper } from '../../src/components/NumberStepper';
import { TimePresetPicker } from '../../src/components/TimePresetPicker';
import { BoxCabinetMap } from '../../src/components/BoxCabinetMap';
import { useMedicationStore } from '../../src/store/useMedicationStore';
import { useDeviceStore } from '../../src/store/useDeviceStore';
import { useSettingsStore } from '../../src/store/useSettingsStore';
import { useAppTheme } from '../../src/theme/useAppTheme';
import { formatDateISO } from '../../src/domain/status';
import {
  computeTimesFromInterval,
  findTimeCollisions,
} from '../../src/domain/schedule';
import { DrawerId, DoseUnit, ScheduleMode } from '../../src/domain/types';

const WEEK_DAYS = [
  { id: 0, label: 'Dom' },
  { id: 1, label: 'Seg' },
  { id: 2, label: 'Ter' },
  { id: 3, label: 'Qua' },
  { id: 4, label: 'Qui' },
  { id: 5, label: 'Sex' },
  { id: 6, label: 'Sáb' },
];

export default function NovoRemedioScreen() {
  const router = useRouter();
  const medications = useMedicationStore((s) => s.medications);
  const addMedication = useMedicationStore((s) => s.addMedication);
  const testDrawer = useDeviceStore((s) => s.testDrawer);
  const getNow = useSettingsStore((s) => s.getNow);
  const defaultTolerance = useSettingsStore((s) => s.toleranceMinutes);
  const defaultAdvance = useSettingsStore((s) => s.defaultAdvanceMinutes);
  const { colors, scaleFont, isHighContrast } = useAppTheme();

  const [step, setStep] = React.useState(1);

  // Campos do formulário
  const [name, setName] = React.useState('');
  const [strength, setStrength] = React.useState('');
  const [doseAmount, setDoseAmount] = React.useState(1);
  const [doseUnit, setDoseUnit] = React.useState<DoseUnit>('comprimido');
  const [scheduleMode, setScheduleMode] = React.useState<ScheduleMode>('fixed');
  const [times, setTimes] = React.useState<string[]>(['08:00']);
  const [intervalHours, setIntervalHours] = React.useState(8);
  const [intervalStartTime, setIntervalStartTime] = React.useState('06:00');
  const [daysOfWeek, setDaysOfWeek] = React.useState<number[]>([
    0, 1, 2, 3, 4, 5, 6,
  ]);
  const [startDate, setStartDate] = React.useState(formatDateISO(getNow()));
  const [hasEndDate, setHasEndDate] = React.useState(false);
  const [durationDays, setDurationDays] = React.useState(7);
  const [endDate, setEndDate] = React.useState('');
  const [toleranceMinutes, setToleranceMinutes] = React.useState(defaultTolerance);
  const [advanceWindowMinutes, setAdvanceWindowMinutes] =
    React.useState(defaultAdvance);
  const [drawer, setDrawer] = React.useState<DrawerId | null>(null);
  const [initialStock, setInitialStock] = React.useState(30);
  const [minAlert, setMinAlert] = React.useState(5);
  const [notes, setNotes] = React.useState('');
  const [errorMsg, setErrorMsg] = React.useState('');
  const [testMessage, setTestMessage] = React.useState('');

  const effectiveTimes = React.useMemo(() => {
    if (scheduleMode === 'interval') {
      return computeTimesFromInterval(intervalStartTime, intervalHours);
    }
    return [...times].sort();
  }, [scheduleMode, times, intervalHours, intervalStartTime]);

  const collisions = React.useMemo(
    () => findTimeCollisions(effectiveTimes, medications),
    [effectiveTimes, medications]
  );

  // Calcula endDate automaticamente a partir de durationDays se o usuário usar o stepper
  const applyDurationDays = (days: number) => {
    setDurationDays(days);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate.trim());
    if (match) {
      const start = new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3])
      );
      start.setDate(start.getDate() + Math.max(0, days - 1));
      setEndDate(formatDateISO(start));
    }
  };

  const toggleDayOfWeek = (dayId: number) => {
    if (daysOfWeek.includes(dayId)) {
      if (daysOfWeek.length > 1) {
        setDaysOfWeek(daysOfWeek.filter((d) => d !== dayId));
      }
    } else {
      setDaysOfWeek([...daysOfWeek, dayId].sort());
    }
  };

  // Gavetas ocupadas por outros remédios ativos
  const occupiedDrawers = medications
    .filter((m) => !m.archivedAt)
    .map((m) => m.drawer);

  // Mapeamento para visualização no BoxCabinetMap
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

  const validateStep = (currentStep: number): boolean => {
    setErrorMsg('');
    if (currentStep === 1) {
      if (!name.trim()) {
        setErrorMsg('Por favor, informe o nome do remédio.');
        return false;
      }
      if (!strength.trim()) {
        setErrorMsg('Informe a dosagem (ex: 500 mg, 20 gotas).');
        return false;
      }
    } else if (currentStep === 2) {
      if (doseAmount <= 0) {
        setErrorMsg('A quantidade deve ser de no mínimo 1.');
        return false;
      }
    } else if (currentStep === 3) {
      if (effectiveTimes.length === 0) {
        setErrorMsg('Selecione pelo menos um horário de tomada.');
        return false;
      }
      if (
        scheduleMode === 'interval' &&
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(intervalStartTime.trim())
      ) {
        setErrorMsg('Informe o horário inicial no formato HH:MM (ex: 06:00).');
        return false;
      }
    } else if (currentStep === 4) {
      if (hasEndDate) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate.trim())) {
          setErrorMsg('Informe a data de término no formato AAAA-MM-DD.');
          return false;
        }
        if (endDate.trim() < startDate.trim()) {
          setErrorMsg('A data de término não pode ser anterior à data de início.');
          return false;
        }
      }
    } else if (currentStep === 5) {
      if (!drawer) {
        setErrorMsg('Selecione uma das gavetas disponíveis na caixa.');
        return false;
      }
    }
    return true;
  };

  const handleNext = () => {
    if (validateStep(step)) {
      setStep((prev) => Math.min(6, prev + 1));
    }
  };

  const handleBack = () => {
    setErrorMsg('');
    if (step > 1) {
      setStep((prev) => prev - 1);
    } else {
      router.back();
    }
  };

  const handleFinish = async () => {
    if (!drawer) return;

    await addMedication({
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
      startDate: startDate.trim(),
      endDate: hasEndDate && endDate.trim() ? endDate.trim() : null,
      drawer,
      toleranceMinutes,
      advanceWindowMinutes,
      paused: false,
      notes: notes.trim() || undefined,
      stock: {
        estimated: Math.max(1, initialStock),
        minAlert: Math.max(1, minAlert),
        updatedAt: new Date().toISOString(),
      },
    });

    router.replace('/(tabs)/remedios');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.bgCanvas }]}>
      <HeaderWithSettings
        showBackButton
        backTitle="Voltar"
        onBack={handleBack}
        title="Cadastrar Remédio"
      />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Indicador de progresso */}
        <View style={styles.progressContainer}>
          <Text
            style={[
              styles.stepTitle,
              { color: colors.textPrimary, fontSize: scaleFont(18) },
            ]}
          >
            Passo {step} de 6
          </Text>
          <View style={styles.progressBar}>
            {[1, 2, 3, 4, 5, 6].map((s) => (
              <View
                key={s}
                style={[
                  styles.progressSegment,
                  { backgroundColor: colors.borderSubtle },
                  s <= step && { backgroundColor: colors.primary },
                ]}
              />
            ))}
          </View>
        </View>

        {/* Mensagem de validação se houver */}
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
            accessibilityRole="alert"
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

        {/* Passo 1: Nome e Dosagem */}
        {step === 1 && (
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
              },
            ]}
          >
            <Text
              style={[
                styles.cardQuestion,
                { color: colors.textPrimary, fontSize: scaleFont(22) },
              ]}
            >
              Qual é o nome e a dosagem do remédio?
            </Text>

            <Text
              style={[
                styles.inputLabel,
                { color: colors.textPrimary, fontSize: scaleFont(18) },
              ]}
            >
              Nome do medicamento:
            </Text>
            <TextInput
              placeholder="Ex.: Paracetamol, Losartana"
              placeholderTextColor={colors.textMuted}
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
              autoFocus
            />

            <Text
              style={[
                styles.inputLabel,
                { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 16 },
              ]}
            >
              Dosagem prescrita:
            </Text>
            <TextInput
              placeholder="Ex.: 500 mg, 50 mg, 10 ml"
              placeholderTextColor={colors.textMuted}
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
          </View>
        )}

        {/* Passo 2: Quantidade por dose */}
        {step === 2 && (
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
              },
            ]}
          >
            <Text
              style={[
                styles.cardQuestion,
                { color: colors.textPrimary, fontSize: scaleFont(22) },
              ]}
            >
              Quantas unidades o idoso deve tomar por vez?
            </Text>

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
                styles.inputLabel,
                { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 16 },
              ]}
            >
              Tipo de unidade:
            </Text>
            <View style={styles.unitRow}>
              {(
                ['comprimido', 'cápsula', 'gota', 'ml', 'outro'] as DoseUnit[]
              ).map((u) => (
                <TouchableOpacity
                  key={u}
                  onPress={() => setDoseUnit(u)}
                  style={[
                    styles.unitChip,
                    {
                      backgroundColor: colors.bgSurface,
                      borderColor: colors.borderSubtle,
                      borderWidth: colors.borderWidth,
                    },
                    doseUnit === u && {
                      backgroundColor: colors.primaryBg,
                      borderColor: colors.primary,
                      borderWidth: colors.borderWidthStrong,
                    },
                  ]}
                  accessibilityRole="button"
                >
                  <Text
                    style={[
                      styles.unitChipText,
                      { color: colors.textPrimary, fontSize: scaleFont(16) },
                      doseUnit === u && { color: colors.primary },
                    ]}
                  >
                    {u}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Passo 3: Horários do dia (Fixos ou Intervalo) + Dias da semana + Colisão */}
        {step === 3 && (
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
              },
            ]}
          >
            <Text
              style={[
                styles.cardQuestion,
                { color: colors.textPrimary, fontSize: scaleFont(22) },
              ]}
            >
              Em quais horários do dia este remédio deve ser tomado?
            </Text>

            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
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
                    style={[
                      styles.unitChip,
                      {
                        flex: 1,
                        backgroundColor: selected
                          ? colors.primaryBg
                          : colors.bgSurface,
                        borderColor: selected
                          ? colors.primary
                          : colors.borderSubtle,
                        borderWidth: selected
                          ? colors.borderWidthStrong
                          : colors.borderWidth,
                      },
                    ]}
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
                    styles.inputLabel,
                    { color: colors.textPrimary, fontSize: scaleFont(17), marginTop: 10 },
                  ]}
                >
                  Horário da primeira dose (HH:MM):
                </Text>
                <TextInput
                  value={intervalStartTime}
                  onChangeText={setIntervalStartTime}
                  placeholder="Ex: 06:00"
                  maxLength={5}
                  placeholderTextColor={colors.textMuted}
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
                    marginTop: 10,
                  }}
                >
                  Horários gerados: {effectiveTimes.join(' · ')}
                </Text>
              </View>
            )}

            <Text
              style={[
                styles.inputLabel,
                { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 16 },
              ]}
            >
              Dias da semana:
            </Text>
            <View style={styles.unitRow}>
              {WEEK_DAYS.map((day) => {
                const active = daysOfWeek.includes(day.id);
                return (
                  <TouchableOpacity
                    key={day.id}
                    onPress={() => toggleDayOfWeek(day.id)}
                    style={[
                      styles.unitChip,
                      {
                        backgroundColor: active
                          ? colors.primary
                          : colors.bgSurface,
                        borderColor: active
                          ? colors.primary
                          : colors.borderSubtle,
                        borderWidth: colors.borderWidth,
                      },
                    ]}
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

            {collisions.length > 0 && (
              <View
                style={[
                  styles.selectedDrawerBox,
                  {
                    backgroundColor: colors.accentGoldBg,
                    borderColor: colors.accentGold,
                    borderWidth: colors.borderWidth,
                    marginTop: 14,
                    alignItems: 'flex-start',
                  },
                ]}
              >
                <Text
                  style={{
                    color: colors.accentGold,
                    fontWeight: '800',
                    fontSize: scaleFont(16),
                  }}
                >
                  ℹ Alerta Conjunto (Polifarmácia)
                </Text>
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: scaleFont(15),
                    marginTop: 4,
                  }}
                >
                  Coincide com:{' '}
                  {collisions
                    .map((c) => `${c.medicationName} às ${c.time}`)
                    .join('; ')}
                  . A caixa tocará um único alarme acendendo as gavetas juntas.
                </Text>
              </View>
            )}
          </View>
        )}

        {/* Passo 4: Início e término opcional */}
        {step === 4 && (
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
              },
            ]}
          >
            <Text
              style={[
                styles.cardQuestion,
                { color: colors.textPrimary, fontSize: scaleFont(22) },
              ]}
            >
              Duração do tratamento
            </Text>

            <Text
              style={[
                styles.inputLabel,
                { color: colors.textPrimary, fontSize: scaleFont(18) },
              ]}
            >
              Data de início (AAAA-MM-DD):
            </Text>
            <TextInput
              value={startDate}
              onChangeText={setStartDate}
              placeholder="AAAA-MM-DD"
              placeholderTextColor={colors.textMuted}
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

            <TouchableOpacity
              onPress={() => {
                const next = !hasEndDate;
                setHasEndDate(next);
                if (next && !endDate) {
                  applyDurationDays(durationDays);
                }
              }}
              style={styles.checkboxRow}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: hasEndDate }}
            >
              <View
                style={[
                  styles.checkboxBox,
                  {
                    borderColor: isHighContrast ? '#000000' : colors.borderStrong,
                    borderWidth: colors.borderWidth,
                    backgroundColor: colors.bgSurface,
                  },
                  hasEndDate && { backgroundColor: colors.primary },
                ]}
              >
                {hasEndDate && <Text style={styles.checkMark}>✔</Text>}
              </View>
              <Text
                style={[
                  styles.checkboxLabel,
                  { color: colors.textPrimary, fontSize: scaleFont(17) },
                ]}
              >
                Este tratamento tem data final de término (não é contínuo)
              </Text>
            </TouchableOpacity>

            {hasEndDate && (
              <View style={{ marginTop: 12 }}>
                <NumberStepper
                  label="Duração em dias:"
                  value={durationDays}
                  onChange={applyDurationDays}
                  min={1}
                  max={180}
                  unitLabel="dias"
                />

                <Text
                  style={[
                    styles.inputLabel,
                    { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 8 },
                  ]}
                >
                  Data de término (AAAA-MM-DD):
                </Text>
                <TextInput
                  value={endDate}
                  onChangeText={setEndDate}
                  placeholder="Ex.: 2026-12-31"
                  placeholderTextColor={colors.textMuted}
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
              </View>
            )}

            <View style={{ marginTop: 14 }}>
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
                label="Antecedência permitida antes do horário:"
                value={advanceWindowMinutes}
                onChange={setAdvanceWindowMinutes}
                min={0}
                max={60}
                step={5}
                unitLabel="minutos"
              />
            </View>
          </View>
        )}

        {/* Passo 5: Escolha visual da gaveta no mapa 2x3 */}
        {step === 5 && (
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
              },
            ]}
          >
            <Text
              style={[
                styles.cardQuestion,
                { color: colors.textPrimary, fontSize: scaleFont(22) },
              ]}
            >
              Em qual gaveta da caixa física este remédio será colocado?
            </Text>
            <Text
              style={[
                styles.cardHelp,
                { color: colors.textMuted, fontSize: scaleFont(17) },
              ]}
            >
              Toque diretamente em uma das gavetas livres abaixo:
            </Text>

            <BoxCabinetMap
              drawersState={drawersMap}
              selectedDrawer={drawer}
              disabledDrawers={occupiedDrawers}
              onSelectDrawer={(d) => setDrawer(d)}
            />

            {drawer ? (
              <View style={{ marginTop: 10 }}>
                <View
                  style={[
                    styles.selectedDrawerBox,
                    {
                      backgroundColor: colors.primaryBg,
                      borderColor: colors.primary,
                      borderWidth: colors.borderWidth,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.selectedDrawerText,
                      { color: colors.primary, fontSize: scaleFont(19) },
                    ]}
                  >
                    Gaveta selecionada: <Text style={{ fontWeight: '800' }}>Gaveta {drawer}</Text>
                  </Text>
                </View>

                <AccessibleButton
                  title={`💡 Testar Gaveta ${drawer} (LED + Buzzer)`}
                  onPress={async () => {
                    await testDrawer(drawer);
                    setTestMessage(
                      `LED da Gaveta ${drawer} aceso e bip curto acionado na caixa!`
                    );
                    setTimeout(() => setTestMessage(''), 3500);
                  }}
                  variant="secondary"
                />

                {testMessage ? (
                  <Text
                    style={{
                      color: colors.secondary,
                      fontWeight: '700',
                      fontSize: scaleFont(15),
                      textAlign: 'center',
                      marginTop: 4,
                    }}
                  >
                    {testMessage}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        )}

        {/* Passo 6: Estoque inicial e Revisão */}
        {step === 6 && (
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderWidth: colors.borderWidth,
              },
            ]}
          >
            <Text
              style={[
                styles.cardQuestion,
                { color: colors.textPrimary, fontSize: scaleFont(22) },
              ]}
            >
              Estoque inicial e observações finais
            </Text>

            <NumberStepper
              label="Quantos comprimidos estão sendo colocados na gaveta agora?"
              value={initialStock}
              onChange={setInitialStock}
              min={1}
              max={200}
              step={5}
              unitLabel="unidades"
            />

            <NumberStepper
              label="Avisar quando restar menos de:"
              value={minAlert}
              onChange={setMinAlert}
              min={1}
              max={30}
              unitLabel="unidades"
            />

            <Text
              style={[
                styles.inputLabel,
                { color: colors.textPrimary, fontSize: scaleFont(18), marginTop: 12 },
              ]}
            >
              Instruções extras (opcional):
            </Text>
            <TextInput
              placeholder="Ex.: Tomar após o almoço, não deitar após tomar"
              placeholderTextColor={colors.textMuted}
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

            {/* Resumo de revisão */}
            <View
              style={[
                styles.reviewSummary,
                {
                  backgroundColor: colors.bgCanvas,
                  borderColor: colors.borderSubtle,
                  borderWidth: colors.borderWidth,
                },
              ]}
            >
              <Text
                style={[
                  styles.reviewTitle,
                  { color: colors.textPrimary, fontSize: scaleFont(18) },
                ]}
              >
                Resumo do Cadastro:
              </Text>
              <Text
                style={[
                  styles.reviewItem,
                  { color: colors.textMuted, fontSize: scaleFont(17) },
                ]}
              >
                • Remédio: <Text style={{ fontWeight: '800', color: colors.textPrimary }}>{name} ({strength})</Text>
              </Text>
              <Text
                style={[
                  styles.reviewItem,
                  { color: colors.textMuted, fontSize: scaleFont(17) },
                ]}
              >
                • Dose: <Text style={{ fontWeight: '800', color: colors.textPrimary }}>{doseAmount} {doseUnit}(s)</Text>
              </Text>
              <Text
                style={[
                  styles.reviewItem,
                  { color: colors.textMuted, fontSize: scaleFont(17) },
                ]}
              >
                • Horários: <Text style={{ fontWeight: '800', color: colors.textPrimary }}>{effectiveTimes.join(', ')}</Text>
              </Text>
              <Text
                style={[
                  styles.reviewItem,
                  { color: colors.textMuted, fontSize: scaleFont(17) },
                ]}
              >
                • Gaveta na caixa: <Text style={{ fontWeight: '800', color: colors.textPrimary }}>Gaveta {drawer}</Text>
              </Text>
            </View>
          </View>
        )}

        {/* Botão de avançar ou finalizar */}
        <View style={styles.navigationButtons}>
          {step < 6 ? (
            <AccessibleButton
              title="Avançar para o próximo passo →"
              onPress={handleNext}
              variant="primary"
              size="large"
            />
          ) : (
            <AccessibleButton
              title="✔ Salvar e programar na caixa"
              onPress={handleFinish}
              variant="success"
              size="large"
            />
          )}
        </View>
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
  progressContainer: {
    marginBottom: 12,
  },
  stepTitle: {
    fontWeight: '700',
    marginBottom: 6,
  },
  progressBar: {
    flexDirection: 'row',
    gap: 6,
  },
  progressSegment: {
    flex: 1,
    height: 8,
    borderRadius: 4,
  },
  errorBox: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  errorText: {
    fontWeight: '700',
  },
  stepCard: {
    borderRadius: 18,
    padding: 18,
    marginBottom: 16,
  },
  cardQuestion: {
    fontWeight: '800',
    marginBottom: 12,
    lineHeight: 28,
  },
  cardHelp: {
    marginBottom: 8,
  },
  inputLabel: {
    fontWeight: '700',
    marginBottom: 6,
  },
  textInput: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 56,
  },
  unitRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  unitChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  unitChipText: {
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 18,
  },
  checkboxBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkMark: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 18,
  },
  checkboxLabel: {
    flex: 1,
    lineHeight: 22,
  },
  selectedDrawerBox: {
    borderRadius: 12,
    padding: 12,
    marginTop: 10,
    alignItems: 'center',
  },
  selectedDrawerText: {},
  reviewSummary: {
    borderRadius: 12,
    padding: 14,
    marginTop: 16,
  },
  reviewTitle: {
    fontWeight: '800',
    marginBottom: 8,
  },
  reviewItem: {
    marginVertical: 2,
  },
  navigationButtons: {
    gap: 10,
  },
});
