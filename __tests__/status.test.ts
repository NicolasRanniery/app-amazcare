import {
  calculateDoseStatus,
  checkDuplicateDose,
  classifyOutOfScheduleDrawerOpen,
  isWithinAdvanceWindow,
} from '../src/domain/status';
import { DoseEvent, Medication } from '../src/domain/types';

describe('Domain: status.ts (Clock-derived pure status logic)', () => {
  const scheduledItem = {
    medicationId: 'med-1',
    date: '2026-11-23',
    time: '08:00',
    scheduledFor: '2026-11-23T08:00:00',
  };

  it('marks as pendente when current clock is before scheduled time', () => {
    const now = new Date(2026, 10, 23, 7, 45, 0); // 07:45
    const res = calculateDoseStatus(scheduledItem, [], { now });
    expect(res.status).toBe('pendente');
    expect(res.autoMissed).toBe(false);
  });

  it('marks as atrasada when current clock is within tolerance (e.g. 20 min after)', () => {
    const now = new Date(2026, 10, 23, 8, 20, 0); // 08:20 (scheduled for 08:00)
    const res = calculateDoseStatus(scheduledItem, [], {
      now,
      toleranceMinutes: 60,
    });
    expect(res.status).toBe('atrasada');
    expect(res.autoMissed).toBe(false);
  });

  it('marks as andamento when alarm is currently active for this dose', () => {
    const now = new Date(2026, 10, 23, 8, 5, 0);
    const res = calculateDoseStatus(scheduledItem, [], {
      now,
      activeAlarmDate: '2026-11-23',
      activeAlarmTime: '08:00',
      activeAlarmMedicationIds: ['med-1'],
    });
    expect(res.status).toBe('andamento');
  });

  it('automatically transitions to esquecida when tolerance window expires (e.g. 70 min after with 60 min tolerance)', () => {
    const now = new Date(2026, 10, 23, 9, 15, 0); // 09:15 (75 minutes after 08:00)
    const res = calculateDoseStatus(scheduledItem, [], {
      now,
      toleranceMinutes: 60,
    });
    expect(res.status).toBe('esquecida');
    expect(res.autoMissed).toBe(true);
  });

  it('respects existing event status if already recorded', () => {
    const now = new Date(2026, 10, 23, 14, 0, 0);
    const existingEvents: DoseEvent[] = [
      {
        id: 'ev-1',
        medicationId: 'med-1',
        scheduledFor: '2026-11-23T08:00:00',
        status: 'registrada',
        takenAt: '2026-11-23T08:05:00',
        source: 'caixa',
      },
    ];

    const res = calculateDoseStatus(scheduledItem, existingEvents, { now });
    expect(res.status).toBe('registrada');
    expect(res.event?.id).toBe('ev-1');
  });

  it('detects duplicate dose to prevent double dosing (repetição indevida)', () => {
    const events: DoseEvent[] = [
      {
        id: 'ev-1',
        medicationId: 'med-1',
        scheduledFor: '2026-11-23T08:00:00',
        status: 'registrada',
        takenAt: '2026-11-23T08:02:15',
        source: 'caixa',
      },
    ];

    const duplicateCheck = checkDuplicateDose(
      'med-1',
      '2026-11-23T08:00:00',
      events
    );
    expect(duplicateCheck.isDuplicate).toBe(true);
    expect(duplicateCheck.lastTakenAt).toBe('2026-11-23T08:02:15');

    const noDuplicate = checkDuplicateDose(
      'med-2',
      '2026-11-23T08:00:00',
      events
    );
    expect(noDuplicate.isDuplicate).toBe(false);
  });

  it('classifies out-of-schedule drawer openings (early, duplicate, post-tolerance, harmless)', () => {
    const med: Medication = {
      id: 'med-1',
      name: 'Losartana',
      strength: '50 mg',
      dose: { amount: 1, unit: 'comprimido' },
      times: ['08:00', '20:00'],
      startDate: '2026-11-01',
      endDate: null,
      drawer: 1,
      advanceWindowMinutes: 15,
      toleranceMinutes: 60,
      stock: { estimated: 20, minAlert: 5, updatedAt: '2026-11-23T00:00:00Z' },
    };

    // 07:50 -> within 15 min before 08:00 -> ANTECIPADA
    expect(isWithinAdvanceWindow('2026-11-23', '08:00', new Date(2026, 10, 23, 7, 50, 0), 15)).toBe(true);
    const early = classifyOutOfScheduleDrawerOpen(med, [], new Date(2026, 10, 23, 7, 50, 0));
    expect(early.kind).toBe('ANTECIPADA');

    // 07:00 -> no dose taken, before advance window -> ABERTURA_FORA_DE_HORARIO
    const harmless = classifyOutOfScheduleDrawerOpen(med, [], new Date(2026, 10, 23, 7, 0, 0));
    expect(harmless.kind).toBe('ABERTURA_FORA_DE_HORARIO');

    // 09:30 -> past tolerance (60 min after 08:00) with no recorded dose -> POS_TOLERANCIA
    const late = classifyOutOfScheduleDrawerOpen(med, [], new Date(2026, 10, 23, 9, 30, 0));
    expect(late.kind).toBe('POS_TOLERANCIA');

    // 09:30 -> after 08:05 dose was already taken -> REPETICAO_INDEVIDA
    const takenEvent: DoseEvent[] = [
      {
        id: 'ev-t',
        medicationId: 'med-1',
        scheduledFor: '2026-11-23T08:00:00',
        status: 'registrada',
        takenAt: new Date(2026, 10, 23, 8, 5, 0).toISOString(),
        source: 'caixa',
      },
    ];
    const dup = classifyOutOfScheduleDrawerOpen(med, takenEvent, new Date(2026, 10, 23, 9, 30, 0));
    expect(dup.kind).toBe('REPETICAO_INDEVIDA');
  });
});
