import React from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Switch,
  TextInput,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { HeaderWithSettings } from '../src/components/HeaderWithSettings';
import { AccessibleButton } from '../src/components/AccessibleButton';
import { NumberStepper } from '../src/components/NumberStepper';
import {
  useSettingsStore,
  TextScalePreference,
  DeviceConnectionMode,
} from '../src/store/useSettingsStore';
import { useDeviceStore } from '../src/store/useDeviceStore';
import { useAppTheme } from '../src/theme/useAppTheme';
import { DrawerId } from '../src/domain/types';

export default function AjustesScreen() {
  const router = useRouter();
  const textScale = useSettingsStore((s) => s.textScale);
  const setTextScale = useSettingsStore((s) => s.setTextScale);
  const highContrast = useSettingsStore((s) => s.highContrast);
  const setHighContrast = useSettingsStore((s) => s.setHighContrast);
  const voiceInstructions = useSettingsStore((s) => s.voiceInstructions);
  const setVoiceInstructions = useSettingsStore((s) => s.setVoiceInstructions);
  const toleranceMinutes = useSettingsStore((s) => s.toleranceMinutes);
  const setToleranceMinutes = useSettingsStore((s) => s.setToleranceMinutes);
  const reminderIntervalMinutes = useSettingsStore(
    (s) => s.reminderIntervalMinutes
  );
  const setReminderIntervalMinutes = useSettingsStore(
    (s) => s.setReminderIntervalMinutes
  );
  const defaultAdvanceMinutes = useSettingsStore(
    (s) => s.defaultAdvanceMinutes
  );
  const setDefaultAdvanceMinutes = useSettingsStore(
    (s) => s.setDefaultAdvanceMinutes
  );
  const caregiverEnabled = useSettingsStore((s) => s.caregiverEnabled);
  const caregiverName = useSettingsStore((s) => s.caregiverName);
  const caregiverContact = useSettingsStore((s) => s.caregiverContact);
  const caregiverNotifications = useSettingsStore(
    (s) => s.caregiverNotifications
  );
  const setCaregiverConfig = useSettingsStore((s) => s.setCaregiverConfig);

  const deviceMode = useSettingsStore((s) => s.deviceMode);
  const esp32Host = useSettingsStore((s) => s.esp32Host);

  const deviceStatus = useDeviceStore((s) => s.status);
  const toggleWifi = useDeviceStore((s) => s.toggleWifi);
  const testDrawer = useDeviceStore((s) => s.testDrawer);
  const switchConnection = useDeviceStore((s) => s.switchConnection);
  const pingDevice = useDeviceStore((s) => s.pingDevice);

  const [hostInput, setHostInput] = React.useState(esp32Host);
  const [pingResult, setPingResult] = React.useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [pingLoading, setPingLoading] = React.useState(false);
  const [testedMsg, setTestedMsg] = React.useState('');

  const { colors, scaleFont, isHighContrast } = useAppTheme();

  const isHttpsWeb =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:';

  return (
    <View style={[styles.container, { backgroundColor: colors.bgCanvas }]}>
      <HeaderWithSettings
        showBackButton
        backTitle="Voltar"
        title="Ajustes e Acessibilidade"
      />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Status da Caixa AMAZCARE */}
        <View
          style={[
            styles.sectionCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderWidth: colors.borderWidth,
            },
          ]}
        >
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, fontSize: scaleFont(22) },
            ]}
          >
            Conexão com a Caixa
          </Text>
          <View style={styles.statusRow}>
            <Text
              style={[
                styles.statusLabel,
                { color: colors.textMuted, fontSize: scaleFont(17) },
              ]}
            >
              Comunicação Wi-Fi:
            </Text>
            <View
              style={[
                styles.chipBadge,
                {
                  backgroundColor: deviceStatus.online
                    ? colors.primaryBg
                    : colors.urgentBg,
                  borderColor: deviceStatus.online
                    ? colors.primary
                    : colors.urgent,
                  borderWidth: isHighContrast ? 2 : 0,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  {
                    color: deviceStatus.online
                      ? colors.primary
                      : colors.urgent,
                    fontSize: scaleFont(15),
                  },
                ]}
              >
                {deviceStatus.online ? '✔ Conectada' : '✖ Desconectada'}
              </Text>
            </View>
          </View>

          <View style={styles.statusRow}>
            <Text
              style={[
                styles.statusLabel,
                { color: colors.textMuted, fontSize: scaleFont(17) },
              ]}
            >
              Modo do Dispositivo:
            </Text>
            <Text
              style={[
                styles.statusValue,
                { color: colors.textPrimary, fontSize: scaleFont(17) },
              ]}
            >
              {deviceMode === 'http' ? 'ESP32 Real (HTTP)' : 'Simulador (Mock)'}
            </Text>
          </View>

          <View style={styles.statusRow}>
            <Text
              style={[
                styles.statusLabel,
                { color: colors.textMuted, fontSize: scaleFont(17) },
              ]}
            >
              Última Sincronização:
            </Text>
            <Text
              style={[
                styles.statusValue,
                { color: colors.textPrimary, fontSize: scaleFont(17) },
              ]}
            >
              {deviceStatus.lastSyncAt
                ? new Date(deviceStatus.lastSyncAt).toLocaleTimeString('pt-BR')
                : 'Pendente'}
            </Text>
          </View>

          <Text
            style={[
              styles.statusLabel,
              { color: colors.textPrimary, fontSize: scaleFont(16), marginTop: 10, marginBottom: 6 },
            ]}
          >
            Selecionar origem dos dados:
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
            {(
              [
                { id: 'mock', label: 'Simulador (Mock)' },
                { id: 'http', label: 'ESP32 Real (Wi-Fi)' },
              ] as Array<{ id: DeviceConnectionMode; label: string }>
            ).map((opt) => {
              const selected = deviceMode === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  onPress={() => {
                    setPingResult(null);
                    switchConnection(opt.id, hostInput);
                  }}
                  style={[
                    styles.scaleChip,
                    {
                      backgroundColor: selected
                        ? colors.primary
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
                      color: selected ? '#FFFFFF' : colors.textPrimary,
                      fontWeight: '700',
                      fontSize: scaleFont(15),
                    }}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {deviceMode === 'http' && (
            <View style={{ marginBottom: 10, gap: 8 }}>
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: scaleFont(15),
                  fontWeight: '600',
                }}
              >
                Endereço IP ou mDNS do ESP32 (ex: http://192.168.1.50):
              </Text>
              <TextInput
                value={hostInput}
                onChangeText={setHostInput}
                placeholder="http://192.168.x.x ou http://amazcare.local"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={{
                  borderWidth: colors.borderWidth,
                  borderColor: colors.borderSubtle,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  color: colors.textPrimary,
                  backgroundColor: colors.bgCanvas,
                  fontSize: scaleFont(17),
                }}
              />

              {isHttpsWeb && (
                <View
                  style={{
                    backgroundColor: colors.accentGoldBg,
                    borderColor: colors.accentGold,
                    borderWidth: colors.borderWidth,
                    borderRadius: 10,
                    padding: 10,
                  }}
                >
                  <Text
                    style={{
                      color: colors.accentGold,
                      fontSize: scaleFont(14),
                      fontWeight: '700',
                    }}
                  >
                    ⚠ Aviso Web HTTPS: Navegadores bloqueiam chamadas locais HTTP (192.168.x.x) a partir de sites HTTPS como a Vercel. Para testar o ESP32 na rede local, abra o app via Expo Go no celular (npm start) ou localmente em http://localhost:8081 (npm run web).
                  </Text>
                </View>
              )}

              <AccessibleButton
                title={pingLoading ? 'Testando conexão...' : '🔌 Conectar e Testar (Ping)'}
                loading={pingLoading}
                onPress={async () => {
                  setPingLoading(true);
                  switchConnection('http', hostInput);
                  const res = await pingDevice();
                  setPingResult({
                    ok: res.ok,
                    message: res.rssi
                      ? `${res.message} · Sinal Wi-Fi: ${res.rssi} dBm`
                      : res.message,
                  });
                  setPingLoading(false);
                }}
                variant="secondary"
              />

              {pingResult && (
                <Text
                  style={{
                    color: pingResult.ok ? colors.primary : colors.urgent,
                    fontWeight: '700',
                    fontSize: scaleFont(15),
                  }}
                >
                  {pingResult.ok ? '✔' : '✖'} {pingResult.message}
                </Text>
              )}
            </View>
          )}

          {deviceMode === 'mock' && (
            <AccessibleButton
              title={
                deviceStatus.online
                  ? 'Simular queda da conexão Wi-Fi'
                  : 'Restaurar conexão Wi-Fi'
              }
              onPress={toggleWifi}
              variant="outline"
            />
          )}
        </View>

        {/* Tamanho da Fonte */}
        <View
          style={[
            styles.sectionCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderWidth: colors.borderWidth,
            },
          ]}
        >
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, fontSize: scaleFont(22) },
            ]}
          >
            Tamanho do Texto
          </Text>
          <Text
            style={[
              styles.sectionDesc,
              { color: colors.textMuted, fontSize: scaleFont(16) },
            ]}
          >
            Ajuste para facilitar a leitura caso prefira letras maiores.
          </Text>

          <View style={styles.scaleRow}>
            {(
              [
                { id: 'normal', label: 'Normal' },
                { id: 'large', label: 'Grande' },
                { id: 'extra', label: 'Extra Grande' },
              ] as Array<{ id: TextScalePreference; label: string }>
            ).map((item) => {
              const isSelected = textScale === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => setTextScale(item.id)}
                  style={[
                    styles.scaleChip,
                    {
                      backgroundColor: isSelected
                        ? colors.primary
                        : colors.bgSurface,
                      borderColor: isSelected
                        ? colors.primary
                        : colors.borderSubtle,
                      borderWidth: isSelected
                        ? colors.borderWidthStrong
                        : colors.borderWidth,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Tamanho de texto ${item.label}`}
                >
                  <Text
                    style={[
                      styles.scaleText,
                      {
                        color: isSelected ? '#FFFFFF' : colors.textPrimary,
                        fontSize: scaleFont(15),
                      },
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Alto Contraste */}
        <View
          style={[
            styles.sectionCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderWidth: colors.borderWidth,
            },
          ]}
        >
          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text
                style={[
                  styles.switchTitle,
                  { color: colors.textPrimary, fontSize: scaleFont(20) },
                ]}
              >
                Modo Alto Contraste
              </Text>
              <Text
                style={[
                  styles.switchDesc,
                  { color: colors.textMuted, fontSize: scaleFont(16) },
                ]}
              >
                Aumenta a espessura de bordas e intensifica o contraste das cores.
              </Text>
            </View>
            <Switch
              value={highContrast}
              onValueChange={setHighContrast}
              trackColor={{
                false: colors.borderSubtle,
                true: colors.primary,
              }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* Leitura por Voz (TTS) */}
        <View
          style={[
            styles.sectionCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderWidth: colors.borderWidth,
            },
          ]}
        >
          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text
                style={[
                  styles.switchTitle,
                  { color: colors.textPrimary, fontSize: scaleFont(20) },
                ]}
              >
                Instruções por Voz
              </Text>
              <Text
                style={[
                  styles.switchDesc,
                  { color: colors.textMuted, fontSize: scaleFont(16) },
                ]}
              >
                Lê automaticamente em voz alta os nomes dos remédios e qual gaveta abrir na hora do alarme.
              </Text>
            </View>
            <Switch
              value={voiceInstructions}
              onValueChange={setVoiceInstructions}
              trackColor={{
                false: colors.borderSubtle,
                true: colors.primary,
              }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* Tolerância, Lembretes e Antecedência */}
        <View
          style={[
            styles.sectionCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderWidth: colors.borderWidth,
            },
          ]}
        >
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, fontSize: scaleFont(22) },
            ]}
          >
            Tolerância e Lembretes
          </Text>
          <Text
            style={[
              styles.sectionDesc,
              { color: colors.textMuted, fontSize: scaleFont(16) },
            ]}
          >
            Configure os prazos de esquecimento, repetição do alarme e abertura antecipada.
          </Text>

          <NumberStepper
            label="Janela de tolerância para esquecimento:"
            value={toleranceMinutes}
            onChange={setToleranceMinutes}
            min={15}
            max={180}
            step={15}
            unitLabel="minutos"
          />

          <NumberStepper
            label="Intervalo de repetição dos lembretes:"
            value={reminderIntervalMinutes}
            onChange={setReminderIntervalMinutes}
            min={5}
            max={30}
            step={5}
            unitLabel="minutos"
          />

          <NumberStepper
            label="Antecedência padrão permitida:"
            value={defaultAdvanceMinutes}
            onChange={setDefaultAdvanceMinutes}
            min={0}
            max={60}
            step={5}
            unitLabel="minutos"
          />
        </View>

        {/* Teste de Gavetas da Caixa (Seção 4 e 12) */}
        <View
          style={[
            styles.sectionCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderWidth: colors.borderWidth,
            },
          ]}
        >
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, fontSize: scaleFont(22) },
            ]}
          >
            Testar Gavetas da Caixa
          </Text>
          <Text
            style={[
              styles.sectionDesc,
              { color: colors.textMuted, fontSize: scaleFont(16) },
            ]}
          >
            Acende o LED e toca um bip curto na caixa física para confirmar qual gaveta corresponde a cada número.
          </Text>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {([1, 2, 3, 4, 5, 6] as DrawerId[]).map((d) => (
              <TouchableOpacity
                key={d}
                onPress={async () => {
                  await testDrawer(d);
                  setTestedMsg(`Teste enviado: Gaveta ${d} com LED aceso e bip curto!`);
                  setTimeout(() => setTestedMsg(''), 3500);
                }}
                style={{
                  minWidth: '30%',
                  flex: 1,
                  minHeight: 48,
                  borderRadius: 10,
                  borderWidth: colors.borderWidth,
                  borderColor: colors.secondary,
                  backgroundColor: colors.secondaryBg,
                  justifyContent: 'center',
                  alignItems: 'center',
                  paddingVertical: 10,
                }}
              >
                <Text
                  style={{
                    color: colors.secondary,
                    fontWeight: '700',
                    fontSize: scaleFont(16),
                  }}
                >
                  💡 Gaveta {d}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {testedMsg ? (
            <Text
              style={{
                color: colors.primary,
                fontWeight: '700',
                fontSize: scaleFont(15),
                marginTop: 10,
              }}
            >
              ✔ {testedMsg}
            </Text>
          ) : null}
        </View>

        {/* Notificações Remotas ao Cuidador (Seção 11 - Opcional) */}
        <View
          style={[
            styles.sectionCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              borderWidth: colors.borderWidth,
            },
          ]}
        >
          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text
                style={[
                  styles.switchTitle,
                  { color: colors.textPrimary, fontSize: scaleFont(20) },
                ]}
              >
                Avisos ao Cuidador (Opcional)
              </Text>
              <Text
                style={[
                  styles.switchDesc,
                  { color: colors.textMuted, fontSize: scaleFont(16) },
                ]}
              >
                Registra notificações remotas em caso de esquecimento, estoque baixo ou repetição indevida.
              </Text>
            </View>
            <Switch
              value={caregiverEnabled}
              onValueChange={(val) => setCaregiverConfig({ enabled: val })}
              trackColor={{
                false: colors.borderSubtle,
                true: colors.primary,
              }}
              thumbColor="#FFFFFF"
            />
          </View>

          {caregiverEnabled && (
            <View style={{ marginTop: 12, gap: 10 }}>
              <TextInput
                placeholder="Nome do cuidador ou familiar"
                placeholderTextColor={colors.textMuted}
                value={caregiverName}
                onChangeText={(text) => setCaregiverConfig({ name: text })}
                style={{
                  borderWidth: colors.borderWidth,
                  borderColor: colors.borderSubtle,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  color: colors.textPrimary,
                  backgroundColor: colors.bgCanvas,
                  fontSize: scaleFont(17),
                }}
              />
              <TextInput
                placeholder="Telefone / WhatsApp / E-mail"
                placeholderTextColor={colors.textMuted}
                value={caregiverContact}
                onChangeText={(text) => setCaregiverConfig({ contact: text })}
                style={{
                  borderWidth: colors.borderWidth,
                  borderColor: colors.borderSubtle,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  color: colors.textPrimary,
                  backgroundColor: colors.bgCanvas,
                  fontSize: scaleFont(17),
                }}
              />
              {caregiverNotifications.length > 0 && (
                <View style={{ marginTop: 4 }}>
                  <Text
                    style={{
                      color: colors.textMuted,
                      fontWeight: '700',
                      fontSize: scaleFont(15),
                      marginBottom: 4,
                    }}
                  >
                    Últimos avisos enviados ao cuidador:
                  </Text>
                  {caregiverNotifications.slice(0, 3).map((cn) => (
                    <Text
                      key={cn.id}
                      style={{
                        color: colors.textPrimary,
                        fontSize: scaleFont(14),
                        marginVertical: 2,
                      }}
                    >
                      • [{cn.type}] {cn.message}
                    </Text>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>

        {/* Botão para o Modo de Demonstração (Banca) */}
        <View
          style={[
            styles.demoCard,
            {
              backgroundColor: colors.primaryBg,
              borderColor: colors.primary,
              borderWidth: colors.borderWidthStrong,
            },
          ]}
        >
          <Text
            style={[
              styles.demoTitle,
              { color: colors.primary, fontSize: scaleFont(22) },
            ]}
          >
            Painel de Apresentação Comercial
          </Text>
          <Text
            style={[
              styles.demoDesc,
              { color: colors.textPrimary, fontSize: scaleFont(16) },
            ]}
          >
            Ferramentas para simular horários, acelerar o relógio e controlar os sensores e LEDs da caixa durante a avaliação da banca.
          </Text>

          <AccessibleButton
            title="📟 Abrir Modo Demonstração"
            onPress={() => router.push('/ajustes/demonstracao')}
            variant="primary"
            size="large"
          />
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
  sectionCard: {
    borderRadius: 16,
    padding: 18,
    marginBottom: 14,
  },
  sectionTitle: {
    fontWeight: '800',
    marginBottom: 4,
  },
  sectionDesc: {
    marginBottom: 12,
    lineHeight: 22,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 6,
  },
  statusLabel: {
    fontWeight: '600',
  },
  statusValue: {
    fontWeight: '700',
  },
  chipBadge: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
  },
  chipText: {
    fontWeight: '700',
  },
  scaleRow: {
    flexDirection: 'row',
    gap: 8,
  },
  scaleChip: {
    flex: 1,
    minHeight: 50,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  scaleText: {
    fontWeight: '700',
    textAlign: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  switchTitle: {
    fontWeight: '700',
  },
  switchDesc: {
    marginTop: 2,
    lineHeight: 22,
  },
  demoCard: {
    borderRadius: 16,
    padding: 18,
    marginTop: 8,
  },
  demoTitle: {
    fontWeight: '800',
  },
  demoDesc: {
    marginVertical: 8,
    lineHeight: 22,
  },
});
