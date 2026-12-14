import { MockDeviceGateway } from '../src/device/MockDeviceGateway';
import { DeviceEvent } from '../src/device/DeviceGateway';

describe('Device: MockDeviceGateway (PDF State Machine)', () => {
  let gateway: MockDeviceGateway;

  beforeEach(() => {
    gateway = new MockDeviceGateway();
  });

  it('initializes with all 6 drawers closed, OCIOSA, LEDs off and buzzer off', () => {
    const status = gateway.status$.getValue();
    expect(status.online).toBe(true);
    expect(status.buzzer).toBe(false);
    expect(status.buzzerMode).toBe('off');
    expect(status.drawers[1].open).toBe(false);
    expect(status.drawers[1].led).toBe('off');
    expect(status.drawers[1].workflowState).toBe('OCIOSA');
  });

  it('emits OUT_OF_SCHEDULE_OPEN and enters ABERTA_SEM_DOSE when opened without alarm', async () => {
    const events: DeviceEvent[] = [];
    gateway.events$.subscribe((ev) => {
      if (ev) events.push(ev);
    });

    await gateway.openDrawer(2);

    const status = gateway.status$.getValue();
    expect(status.drawers[2].open).toBe(true);
    expect(status.drawers[2].workflowState).toBe('ABERTA_SEM_DOSE');
    expect(events.some((e) => e.type === 'OUT_OF_SCHEDULE_OPEN')).toBe(true);

    await gateway.closeDrawer(2);
    expect(gateway.status$.getValue().drawers[2].open).toBe(false);
    expect(gateway.status$.getValue().drawers[2].workflowState).toBe('OCIOSA');
  });

  it('handles simultaneous alarms independently (buzzer stops only when NO drawer remains ALERTANDO)', async () => {
    const events: DeviceEvent[] = [];
    gateway.events$.subscribe((ev) => {
      if (ev) events.push(ev);
    });

    // Alarm for Drawer 1 and Drawer 4 -> LEDs blink, buzzer on
    await gateway.triggerAlarm([1, 4]);

    let status = gateway.status$.getValue();
    expect(status.buzzer).toBe(true);
    expect(status.drawers[1].led).toBe('blink');
    expect(status.drawers[1].workflowState).toBe('ALERTANDO');
    expect(status.drawers[4].led).toBe('blink');
    expect(status.drawers[4].workflowState).toBe('ALERTANDO');

    // Opening wrong drawer (e.g. 3) emits WRONG_DRAWER
    await gateway.openDrawer(3);
    expect(
      events.some((e) => e.type === 'WRONG_DRAWER' && e.drawer === 3)
    ).toBe(true);
    await gateway.closeDrawer(3);

    // Opening drawer 1: LED turns solid 'on', state ABERTA_PARA_TOMADA; buzzer stays ON because drawer 4 is still ALERTANDO
    await gateway.openDrawer(1);
    status = gateway.status$.getValue();
    expect(status.drawers[1].led).toBe('on');
    expect(status.drawers[1].workflowState).toBe('ABERTA_PARA_TOMADA');
    expect(status.buzzer).toBe(true);
    expect(status.drawers[4].led).toBe('blink');

    // Closing drawer 1 completes dose 1 independently; drawer 4 remains blinking
    await gateway.closeDrawer(1);
    status = gateway.status$.getValue();
    expect(status.drawers[1].led).toBe('off');
    expect(status.drawers[1].workflowState).toBe('OCIOSA');
    expect(
      events.some(
        (e) =>
          e.type === 'DRAWER_CLOSED' &&
          e.drawer === 1 &&
          e.completedDose === true
      )
    ).toBe(true);
    expect(status.drawers[4].led).toBe('blink');

    // Opening drawer 4: no other drawer ALERTANDO, so buzzer silences
    await gateway.openDrawer(4);
    status = gateway.status$.getValue();
    expect(status.drawers[4].led).toBe('on');
    expect(status.drawers[4].workflowState).toBe('ABERTA_PARA_TOMADA');
    expect(status.buzzer).toBe(false);

    await gateway.closeDrawer(4);
    expect(gateway.status$.getValue().drawers[4].led).toBe('off');
  });

  it('supports duplicate warning pattern (fast_blink + beep_triplo) and sensor noise filtering', async () => {
    const events: DeviceEvent[] = [];
    gateway.events$.subscribe((ev) => {
      if (ev) events.push(ev);
    });

    await gateway.openDrawer(2);
    await gateway.triggerDuplicateWarning(2);
    const status = gateway.status$.getValue();
    expect(status.drawers[2].led).toBe('fast_blink');
    expect(status.buzzerMode).toBe('beep_triplo');

    await gateway.closeDrawer(2);

    // Rapid bounce < 200ms should not emit DRAWER_OPENED or DRAWER_CLOSED
    const countBefore = events.length;
    await gateway.simulateSensorNoise(1);
    expect(events.length).toBe(countBefore + 1);
    expect(events[events.length - 1].type).toBe('SENSOR_NOISE_IGNORED');
  });

  it('toggles Wi-Fi status and emits BOX_OFFLINE / BOX_ONLINE', () => {
    const events: DeviceEvent[] = [];
    gateway.events$.subscribe((ev) => {
      if (ev) events.push(ev);
    });

    expect(gateway.status$.getValue().online).toBe(true);
    gateway.toggleWifi();
    expect(gateway.status$.getValue().online).toBe(false);
    expect(events.some((e) => e.type === 'BOX_OFFLINE')).toBe(true);

    gateway.toggleWifi();
    expect(gateway.status$.getValue().online).toBe(true);
    expect(events.some((e) => e.type === 'BOX_ONLINE')).toBe(true);
  });
});
