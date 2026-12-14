import { DoseEvent, DoseStatus, ScheduledDose, Medication } from './types';
import { getEffectiveTimes } from './schedule';

export const DEFAULT_TOLERANCE_MINUTES = 60;
export const DEFAULT_ADVANCE_WINDOW_MINUTES = 15;

export interface StatusCalculationContext {
  now: Date;
  toleranceMinutes?: number;
  activeAlarmMedicationIds?: string[];
  activeAlarmTime?: string;
  activeAlarmDate?: string;
}

/**
 * Converte data (YYYY-MM-DD) e horário (HH:mm) para um objeto Date.
 */
export function parseScheduledDate(dateStr: string, timeStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hours, minutes] = timeStr.split(':').map(Number);
  return new Date(year, month - 1, day, hours, minutes, 0, 0);
}

/**
 * Formata um objeto Date para "YYYY-MM-DD".
 */
export function formatDateISO(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formata um objeto Date para "HH:mm".
 */
export function formatTimeHM(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * Calcula o status de uma dose em relação ao relógio atual (função pura).
 */
export function calculateDoseStatus(
  scheduled: {
    medicationId: string;
    date: string;
    time: string;
    scheduledFor: string;
  },
  existingEvents: DoseEvent[],
  context: StatusCalculationContext
): { status: DoseStatus; event?: DoseEvent; autoMissed: boolean } {
  const tolerance = context.toleranceMinutes ?? DEFAULT_TOLERANCE_MINUTES;

  // 1. Verifica se já existe um evento registrado ou marcado como esquecido para este horário
  const matchedEvent = existingEvents.find(
    (ev) =>
      ev.medicationId === scheduled.medicationId &&
      ev.scheduledFor === scheduled.scheduledFor
  );

  if (matchedEvent) {
    return {
      status: matchedEvent.status,
      event: matchedEvent,
      autoMissed: false,
    };
  }

  // 2. Verifica se a dose está atualmente em andamento (alarme tocando agora)
  if (
    context.activeAlarmDate === scheduled.date &&
    context.activeAlarmTime === scheduled.time &&
    context.activeAlarmMedicationIds?.includes(scheduled.medicationId)
  ) {
    return {
      status: 'andamento',
      autoMissed: false,
    };
  }

  // 3. Derivação pura do relógio
  const scheduledDate = parseScheduledDate(scheduled.date, scheduled.time);
  const diffMs = context.now.getTime() - scheduledDate.getTime();
  const diffMinutes = Math.floor(diffMs / 60000);

  // Antes do horário previsto
  if (diffMinutes < 0) {
    return {
      status: 'pendente',
      autoMissed: false,
    };
  }

  // No horário ou com pequeno atraso dentro da janela de tolerância
  if (diffMinutes <= tolerance) {
    return {
      status: 'atrasada',
      autoMissed: false,
    };
  }

  // Ultrapassou a janela de tolerância: vira esquecida automaticamente!
  return {
    status: 'esquecida',
    autoMissed: true,
  };
}

/**
 * Detecta se uma dose de um medicamento já foi tomada no mesmo dia/horário ou intervalo recente
 * (Proteção contra repetição indevida).
 */
export function checkDuplicateDose(
  medicationId: string,
  scheduledFor: string,
  events: DoseEvent[],
  minIntervalHours: number = 2
): { isDuplicate: boolean; lastTakenAt?: string } {
  const existing = events.find(
    (ev) =>
      ev.medicationId === medicationId &&
      ev.scheduledFor === scheduledFor &&
      ev.status === 'registrada'
  );

  if (existing && existing.takenAt) {
    return {
      isDuplicate: true,
      lastTakenAt: existing.takenAt,
    };
  }

  // Verifica também se foi tomado em qualquer horário dentro do intervalo mínimo
  const scheduledDate = new Date(scheduledFor).getTime();
  const minIntervalMs = Math.max(1, minIntervalHours) * 3600 * 1000;
  const recentTaken = events.find((ev) => {
    if (
      ev.medicationId !== medicationId ||
      ev.status !== 'registrada' ||
      !ev.takenAt
    ) {
      return false;
    }
    const takenTime = new Date(ev.takenAt).getTime();
    return Math.abs(scheduledDate - takenTime) < minIntervalMs;
  });

  if (recentTaken && recentTaken.takenAt) {
    return {
      isDuplicate: true,
      lastTakenAt: recentTaken.takenAt,
    };
  }

  return { isDuplicate: false };
}

/**
 * Calcula o intervalo mínimo em horas entre doses da rotina de um medicamento.
 */
export function getMinRoutineIntervalHours(med: Medication): number {
  if (med.scheduleMode === 'interval' && med.intervalHours && med.intervalHours > 0) {
    return med.intervalHours;
  }
  const times = getEffectiveTimes(med);
  if (times.length <= 1) return 12; // 1x ao dia: evita repetição nas próximas 12h
  const mins = times
    .map((t) => {
      const [h, m] = t.split(':').map(Number);
      return h * 60 + m;
    })
    .sort((a, b) => a - b);

  let minDiff = 24 * 60;
  for (let i = 1; i < mins.length; i++) {
    minDiff = Math.min(minDiff, mins[i] - mins[i - 1]);
  }
  // Inclui a volta pela meia-noite
  minDiff = Math.min(minDiff, 24 * 60 - mins[mins.length - 1] + mins[0]);
  return Math.max(2, Math.round((minDiff / 60) * 10) / 10);
}

/**
 * Verifica se o horário atual está dentro da janela de antecedência antes da dose prevista.
 */
export function isWithinAdvanceWindow(
  dateStr: string,
  timeStr: string,
  now: Date,
  advanceMinutes: number = DEFAULT_ADVANCE_WINDOW_MINUTES
): boolean {
  const scheduled = parseScheduledDate(dateStr, timeStr);
  const diffBeforeMs = scheduled.getTime() - now.getTime();
  const diffBeforeMin = diffBeforeMs / 60000;
  return diffBeforeMin > 0 && diffBeforeMin <= advanceMinutes;
}

export type DrawerOpenClassification =
  | { kind: 'ANTECIPADA'; scheduledFor: string; time: string }
  | { kind: 'POS_TOLERANCIA'; scheduledFor: string; time: string }
  | { kind: 'REPETICAO_INDEVIDA'; lastTakenAt: string; timeStr: string }
  | { kind: 'ABERTURA_FORA_DE_HORARIO' };

/**
 * Classifica uma abertura de gaveta quando não há alarme tocando no momento (Seções 6.3, 7.4 e 7.5).
 */
export function classifyOutOfScheduleDrawerOpen(
  med: Medication,
  events: DoseEvent[],
  now: Date,
  globalToleranceMinutes: number = DEFAULT_TOLERANCE_MINUTES
): DrawerOpenClassification {
  const todayStr = formatDateISO(now);
  const times = getEffectiveTimes(med);
  const advanceMin = med.advanceWindowMinutes ?? DEFAULT_ADVANCE_WINDOW_MINUTES;
  const toleranceMin = med.toleranceMinutes ?? globalToleranceMinutes;

  // 1. Verifica abertura antecipada dentro da janela antecedencia_min
  for (const t of times) {
    const scheduledFor = `${todayStr}T${t}:00`;
    const alreadyResolved = events.some(
      (ev) => ev.medicationId === med.id && ev.scheduledFor === scheduledFor
    );
    if (!alreadyResolved && isWithinAdvanceWindow(todayStr, t, now, advanceMin)) {
      return { kind: 'ANTECIPADA', scheduledFor, time: t };
    }
  }

  // 2. Verifica se já foi tomada recentemente (risco de repetição indevida)
  const minIntervalH = getMinRoutineIntervalHours(med);
  const minIntervalMs = minIntervalH * 3600 * 1000;
  const recentTaken = [...events]
    .filter(
      (ev) =>
        ev.medicationId === med.id &&
        ev.status === 'registrada' &&
        !!ev.takenAt
    )
    .sort((a, b) => (b.takenAt || '').localeCompare(a.takenAt || ''))[0];

  if (recentTaken && recentTaken.takenAt) {
    const elapsedMs = now.getTime() - new Date(recentTaken.takenAt).getTime();
    if (elapsedMs >= 0 && elapsedMs < minIntervalMs) {
      return {
        kind: 'REPETICAO_INDEVIDA',
        lastTakenAt: recentTaken.takenAt,
        timeStr: recentTaken.takenAt.slice(11, 16),
      };
    }
  }

  // 3. Verifica se existe dose de hoje que passou da tolerância (ex: esquecida automaticamente) e ainda não foi tomada
  for (const t of [...times].reverse()) {
    const scheduledFor = `${todayStr}T${t}:00`;
    const scheduledDate = parseScheduledDate(todayStr, t);
    const diffMin = (now.getTime() - scheduledDate.getTime()) / 60000;
    const matched = events.find(
      (ev) => ev.medicationId === med.id && ev.scheduledFor === scheduledFor
    );
    if (
      diffMin > toleranceMin &&
      (!matched || matched.status === 'esquecida')
    ) {
      return { kind: 'POS_TOLERANCIA', scheduledFor, time: t };
    }
  }

  // 4. Caso contrário, é uma abertura fora de horário sem risco de duplicidade
  return { kind: 'ABERTURA_FORA_DE_HORARIO' };
}
