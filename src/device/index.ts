import { DeviceGateway } from './DeviceGateway';
import { MockDeviceGateway } from './MockDeviceGateway';
import { HttpDeviceGateway } from './HttpDeviceGateway';

let gatewayInstance: DeviceGateway | null = null;

export function getDeviceGateway(): DeviceGateway {
  if (!gatewayInstance) {
    const mode = process.env.EXPO_PUBLIC_DEVICE_MODE || 'mock';
    const host = process.env.EXPO_PUBLIC_ESP32_HOST || 'http://amazcare.local';
    if (mode === 'http') {
      gatewayInstance = new HttpDeviceGateway(host);
    } else {
      gatewayInstance = new MockDeviceGateway();
    }
  }
  return gatewayInstance;
}

export function switchDeviceGateway(
  mode: 'mock' | 'http',
  host: string = 'http://amazcare.local'
): DeviceGateway {
  if (gatewayInstance?.disconnect) {
    gatewayInstance.disconnect();
  }
  if (mode === 'http') {
    gatewayInstance = new HttpDeviceGateway(host);
  } else {
    gatewayInstance = new MockDeviceGateway();
  }
  return gatewayInstance;
}

export * from './DeviceGateway';
export * from './MockDeviceGateway';
export * from './HttpDeviceGateway';
