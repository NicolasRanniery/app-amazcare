import {
  Medication,
  ScheduledDose,
  GroupedDoseMoment,
  DrawerId,
  DoseEvent,
} from './types';

/**
 * Calcula horários fixos diários a partir de um horário inicial e intervalo em horas.
 * Ex: startTime='06:00', intervalHours=8 -> ['06:00', '14:00', '22:00']
 */
export function computeTimesFromInterval(
  startTime: string,
  intervalHours: number
): string[] {
  if (!intervalHours || intervalHours <= 0 || intervalHours > 24) {
    return [startTime];
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(startTime.trim());
  if (!match) return ['08:00'];

  const startMinutes = Number(match[1]) * 60 + Number(match[2]);
  const stepMinutes = Math.round(intervalHours * 60);
  const timesSet = new Set<string>();

  for (let offset = 0; offset < 24 * 60; offset += stepMinutes) {
    const total = (startMinutes + offset) % (24 * 60);
    const h = String(Math.floor(total / 60)).padStart(2, '0');
    const m = String(total % 60).padStart(2, '0');
    timesSet.add(`${h}:${m}`);
  }

  return Array.from(timesSet).sort();
}

/**
 * Retorna a lista efetiva de horários ("HH:mm") de um medicamento.
 */
export function getEffectiveTimes(med: Medication): string[] {
  if (
    med.scheduleMode === 'interval' &&
    med.intervalHours &&
    med.intervalHours > 0 &&
    med.intervalStartTime
  ) {
    return computeTimesFromInterval(med.intervalStartTime, med.intervalHours);
  }
  return med.times;
}

/**
 * Retorna se o dia da semana de dateStr (YYYY-MM-DD) está habilitado para o medicamento.
 */
export function isScheduledDayOfWeek(med: Medication, dateStr: string): boolean {
  if (!med.daysOfWeek || med.daysOfWeek.length === 0) {
    return true;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(y, m - 1, d, 12, 0, 0).getDay();
  return med.daysOfWeek.includes(day);
}

/**
 * Retorna se o tratamento do medicamento está ativo na data informada (YYYY-MM-DD).
 */
export function isTreatmentActive(med: Medication, dateStr: string): boolean {
  if (med.archivedAt || med.paused) {
    return false;
  }
  if (med.startDate > dateStr) {
    return false;
  }
  if (med.endDate && med.endDate < dateStr) {
    return false;
  }
  if (!isScheduledDayOfWeek(med, dateStr)) {
    return false;
  }
  return true;
}

/**
 * Retorna se o tratamento do medicamento já foi concluído:
 * - já arquivado; ou
 * - data de término anterior a dateStr; ou
 * - na própria data de término, todas as doses agendadas já foram registradas/esquecidas.
 */
export function isTreatmentFinished(
  med: Medication,
  dateStr: string,
  events: DoseEvent[] = []
): boolean {
  if (med.archivedAt) {
    return true;
  }
  if (med.endDate && med.endDate < dateStr) {
    return true;
  }
  if (med.endDate && med.endDate === dateStr && events.length > 0) {
    const times = getEffectiveTimes(med);
    if (times.length > 0 && isScheduledDayOfWeek(med, dateStr)) {
      const allResolved = times.every((t) =>
        events.some(
          (ev) =>
            ev.medicationId === med.id &&
            ev.scheduledFor === `${dateStr}T${t}:00` &&
            (ev.status === 'registrada' || ev.status === 'esquecida')
        )
      );
      if (allResolved) return true;
    }
  }
  return false;
}

/**
 * Verifica se novos horários coincidem com horários de outros medicamentos ativos (Seção 9).
 */
export function findTimeCollisions(
  times: string[],
  medications: Medication[],
  excludeMedId?: string
): Array<{ time: string; medicationName: string; drawer: DrawerId }> {
  const collisions: Array<{ time: string; medicationName: string; drawer: DrawerId }> = [];

  for (const med of medications) {
    if (med.archivedAt || med.paused || med.id === excludeMedId) continue;
    const medTimes = getEffectiveTimes(med);
    for (const t of times) {
      if (medTimes.includes(t)) {
        collisions.push({
          time: t,
          medicationName: med.name,
          drawer: med.drawer,
        });
      }
    }
  }

  return collisions;
}

/**
 * Gera a lista de doses programadas para uma data específica (YYYY-MM-DD),
 * ordenada cronologicamente por horário.
 */
export function generateDailyDoses(
  medications: Medication[],
  dateStr: string
): Array<Omit<ScheduledDose, 'status' | 'event'>> {
  const result: Array<Omit<ScheduledDose, 'status' | 'event'>> = [];

  for (const med of medications) {
    if (!isTreatmentActive(med, dateStr)) {
      continue;
    }

    const times = getEffectiveTimes(med);
    for (const time of times) {
      result.push({
        medication: med,
        time,
        date: dateStr,
        scheduledFor: `${dateStr}T${time}:00`,
      });
    }
  }

  // Ordena cronologicamente
  return result.sort((a, b) => a.time.localeCompare(b.time));
}

/**
 * Agrupa doses que coincidem no mesmo horário e data (suporte a polifarmácia).
 */
export function groupDosesByMoment(
  scheduledDoses: ScheduledDose[]
): GroupedDoseMoment[] {
  const momentMap = new Map<string, ScheduledDose[]>();

  for (const dose of scheduledDoses) {
    const key = `${dose.date} ${dose.time}`;
    const list = momentMap.get(key) ?? [];
    list.push(dose);
    momentMap.set(key, list);
  }

  const moments: GroupedDoseMoment[] = [];

  for (const [, doses] of momentMap.entries()) {
    if (doses.length === 0) continue;
    const first = doses[0];
    const drawers: DrawerId[] = Array.from(
      new Set(doses.map((d) => d.medication.drawer))
    );

    const isCompleted = doses.every(
      (d) => d.status === 'registrada' || d.status === 'esquecida'
    );

    moments.push({
      time: first.time,
      date: first.date,
      doses,
      drawers,
      isCompleted,
    });
  }

  return moments.sort((a, b) => a.time.localeCompare(b.time));
}

/**
 * Localiza o próximo momento de medicação pendente ou em andamento.
 */
export function findNextMoment(
  moments: GroupedDoseMoment[]
): GroupedDoseMoment | null {
  for (const moment of moments) {
    const hasPendingOrActive = moment.doses.some(
      (d) =>
        d.status === 'pendente' ||
        d.status === 'andamento' ||
        d.status === 'atrasada'
    );
    if (hasPendingOrActive) {
      return moment;
    }
  }
  return null;
}
