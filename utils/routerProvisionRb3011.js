/**
 * Isolated, controlled provisioning scripts for RB3011UiAS.
 *
 * This model has NO built-in radio. ether1 remains the untouched DHCP WAN.
 * ether2 is a dedicated local admin/configuration management port on its own
 * isolated network. ether3-ether10 and sfp1 are moved out of the factory bridge
 * into bridge-hotbando for external APs. No /interface wireless or /interface
 * wifi command is emitted here.
 */

const crypto = require('crypto');
const { getPublicBaseUrl } = require('./publicBaseUrl');
const wifiSsid = require('./wifiSsid');

const PUBLIC_BASE_URL = getPublicBaseUrl();
const SERVER_PUBLIC_HOST = process.env.SERVER_PUBLIC_HOST || process.env.SERVER_PUBLIC_IP || 'hotbandowifi.online';
const SERVER_PUBLIC_IS_IP = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(SERVER_PUBLIC_HOST);
const RADIUS_SECRET = process.env.RADIUS_SECRET || '';
const MIKROTIK_API_PASSWORD = process.env.MIKROTIK_API_PASSWORD || '';
const HOTSPOT_ADMIN_PASSWORD = process.env.HOTSPOT_ADMIN_PASSWORD || '';
const DEFAULT_SSID = process.env.DEFAULT_SSID || wifiSsid.DEFAULT_SSID;
const HOTSPOT_IP = process.env.HOTSPOT_IP || '10.5.50.1';
const HOTSPOT_NET_RAW = process.env.HOTSPOT_SUBNET || '10.5.50.0/24';
const HOTSPOT_CIDR = HOTSPOT_NET_RAW.includes('/') ? HOTSPOT_NET_RAW : `${HOTSPOT_NET_RAW}/24`;
const [HOTSPOT_NET_BASE, HOTSPOT_PREFIX_LEN] = HOTSPOT_CIDR.split('/');
const HOTSPOT_NET_PREFIX = HOTSPOT_NET_BASE.replace(/\.\d+$/, '');
const HOTSPOT_DNS = process.env.HOTSPOT_DNS || '8.8.8.8';
const BOARD_NAME = 'RB3011UiAS';
// ether1 is the ISP WAN. ether2 is reserved for local admin/configuration
// management; the remaining ports carry external APs on bridge-hotbando.
const MANAGEMENT_PORT = 'ether2';
const CLIENT_PORTS = Object.freeze(['ether3', 'ether4', 'ether5', 'ether6', 'ether7', 'ether8', 'ether9', 'ether10', 'sfp1']);
const CLIENT_PORT_COMMENT = 'HotBando client AP port';
const MGMT_NET_RAW = process.env.HOTBANDO_MGMT_SUBNET || '192.168.99.0/24';
const MGMT_CIDR = MGMT_NET_RAW.includes('/') ? MGMT_NET_RAW : `${MGMT_NET_RAW}/24`;
const [MGMT_NET_BASE, MGMT_PREFIX_LEN] = MGMT_CIDR.split('/');
const MGMT_NET_PREFIX = MGMT_NET_BASE.replace(/\.\d+$/, '');
const MGMT_IP = process.env.HOTBANDO_MGMT_IP || `${MGMT_NET_PREFIX}.1`;
if (!MGMT_IP.startsWith(`${MGMT_NET_PREFIX}.`)) {
    throw new Error('HOTBANDO_MGMT_IP must be inside HOTBANDO_MGMT_SUBNET');
}
const MGMT_DHCP_START = process.env.HOTBANDO_MGMT_DHCP_START || `${MGMT_NET_PREFIX}.10`;
const MGMT_DHCP_END = process.env.HOTBANDO_MGMT_DHCP_END || `${MGMT_NET_PREFIX}.254`;
const MGMT_ADDRESS_COMMENT = 'HotBando admin management gateway';
const MGMT_POOL_NAME = 'hotbando-mgmt-pool';
const MGMT_POOL_COMMENT = 'HotBando admin management pool';
const MGMT_DHCP_NAME = 'hotbando-mgmt-dhcp';
const MGMT_DHCP_COMMENT = 'HotBando admin management DHCP';
const MGMT_INPUT_COMMENT = 'HotBando admin management input';
const MGMT_ISOLATION_COMMENT = 'HotBando admin management isolation';
const ISRG_ROOT_X1_FINGERPRINT = '96bcec06264976f37460779acf28c5a7cfe8a3c0aae11a8ffcee05c0bddf08c6';
const ISRG_ROOT_X1_PEM_ESCAPED = [
    '-----BEGIN CERTIFICATE-----',
    'MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw',
    'TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh',
    'cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4',
    'WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu',
    'ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY',
    'MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc',
    'h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF+',
    '0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX6U',
    'A5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW',
    'T8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyH',
    'B5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UC',
    'B5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUv',
    'KBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWn',
    'OlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTn',
    'jh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWBfEbwrbw',
    'qHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13hef4Y53CI',
    'rU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNV',
    'HRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq',
    'hkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZL',
    'ubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ',
    '3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KK',
    'NFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5',
    'ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7Ur',
    'TkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW0wdeRlN8NwdC',
    'jNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWhscdCb+ZAJzVc',
    'oyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4kqKOJ2qxq',
    '4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA',
    'mRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57d',
    'emyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=',
    '-----END CERTIFICATE-----'
].join('\\n') + '\\n';

function sanitize(value) {
    const raw = String(value ?? '');
    if (/[\u0000-\u001f\u007f]/.test(raw)) throw new Error('RouterOS string values must not contain control characters');
    return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');
}

function validateEnrollmentSessionId(sessionId) {
    if (!/^[0-9a-f-]{36}$/i.test(String(sessionId || ''))) throw new Error('A provisioning session ID is required');
    return String(sessionId);
}

function modelGuards() {
    return `:local hbBoardName [/system resource get board-name]
:if ($hbBoardName != "${BOARD_NAME}") do={ :error "HotBando enrollment is selected for ${BOARD_NAME}; this router reports a different board. Stopped." }
:local hbRouterOsVersion [/system resource get version]
:local hbVerDot [:find $hbRouterOsVersion "."]
:local hbOsMajor [:tonum [:pick $hbRouterOsVersion 0 $hbVerDot]]
:local hbOsMinor 0
:local hbVerRest [:pick $hbRouterOsVersion ($hbVerDot + 1) [:len $hbRouterOsVersion]]
:local hbMinEnd [:len $hbVerRest]
:local hbDot2 [:find $hbVerRest "."]
:local hbSpace [:find $hbVerRest " "]
:if ([:typeof $hbDot2] != "nil" and $hbDot2 < $hbMinEnd) do={ :set hbMinEnd $hbDot2 }
:if ([:typeof $hbSpace] != "nil" and $hbSpace < $hbMinEnd) do={ :set hbMinEnd $hbSpace }
:set hbOsMinor [:tonum [:pick $hbVerRest 0 $hbMinEnd]]
:if ($hbOsMajor < 7 or ($hbOsMajor = 7 and $hbOsMinor < 18)) do={ :error "RouterOS 7.18 or newer is required for certificate-verified enrollment; upgrade this ${BOARD_NAME} first." }`;
}

// RouterOS 7.21+ uses builtin-trust-store=all; 7.19/7.20 use builtin-trust-anchors=trusted;
// 7.18.x lacks built-in CA trust settings altogether (even mentioning those properties throws
// a parse error at script load), so evaluate built-in settings dynamically via :parse only
// on 7.19+ and fall back to importing the pinned ISRG Root X1 CA on 7.18.x.
function trustSetup() {
    return `:local hbCaReady false
:if ($hbOsMajor > 7 or ($hbOsMajor = 7 and $hbOsMinor >= 21)) do={
  :do { [[:parse "/certificate/settings/set builtin-trust-store=all"]]; :set hbCaReady true } on-error={}
}
:if ($hbCaReady = false and ($hbOsMajor > 7 or ($hbOsMajor = 7 and $hbOsMinor >= 19))) do={
  :do { [[:parse "/certificate/settings/set builtin-trust-anchors=trusted"]]; :set hbCaReady true } on-error={}
}
:if ($hbCaReady = false) do={
  :local hbIsrgCerts [/certificate find where fingerprint="${ISRG_ROOT_X1_FINGERPRINT}"]
  :if ([:len $hbIsrgCerts] = 0) do={
    :do { /file remove [find name="hb-isrg-root-x1.pem"] } on-error={}
    /file add name="hb-isrg-root-x1.pem" contents="${ISRG_ROOT_X1_PEM_ESCAPED}"
    :delay 1s
    /certificate import file-name="hb-isrg-root-x1.pem" passphrase=""
    :do { /file remove [find name="hb-isrg-root-x1.pem"] } on-error={}
    :set hbIsrgCerts [/certificate find where fingerprint="${ISRG_ROOT_X1_FINGERPRINT}"]
  }
  :if ([:len $hbIsrgCerts] = 0) do={ :error "HotBando could not verify or import ISRG Root X1 CA trust; certificate-verified enrollment is unavailable" }
  :do { /certificate set $hbIsrgCerts trusted=yes } on-error={}
  :set hbCaReady true
}`;
}

function generateRb3011PreparationScript({ sessionId, preparationToken } = {}) {
    validateEnrollmentSessionId(sessionId);
    if (typeof preparationToken !== 'string' || preparationToken.length < 32) throw new Error('A preparation token is required');
    const responseFile = `hb-prep-rb3011-${sessionId}.txt`;
    return `{
# HOTBANDO RB3011UiAS PREPARATION V1
# Wrapped in { ... } so :local variables survive both .rsc /import and Terminal paste.
${modelGuards()}
${trustSetup()}
/system clock set time-zone-autodetect=no time-zone-name=Africa/Dar_es_Salaam
:if ([:len [/system ntp client servers find where address="time.cloudflare.com"]] = 0) do={ /system ntp client servers add address=time.cloudflare.com }
:if ([:len [/system ntp client servers find where address="time.google.com"]] = 0) do={ /system ntp client servers add address=time.google.com }
/system ntp client set enabled=yes
:local hbNtpReady false
:for hbNtpAttempt from=1 to=180 do={
  :if ($hbNtpReady = false) do={
    :local hbNtpStatus [/system ntp client get status]
    :local hbNtpServer [/system ntp client get synced-server]
    :local hbTickDate [/system clock get date]
    :if (($hbNtpStatus = "synchronized") and ([:len $hbNtpServer] > 0) and ($hbNtpServer != "127.127.1.0") and ([:typeof [:find $hbTickDate "1970"]] = "nil")) do={
      :set hbNtpReady true
    } else={
      :delay 1s
    }
  }
}
:if ($hbNtpReady = false) do={ :error ("NTP synchronization timed out after 180 seconds; status=" . [/system ntp client get status] . " date=" . [/system clock get date] . "; HTTPS enrollment was not attempted") }
:local hbClockDate [/system clock get date]
:local hbClockTime [/system clock get time]
:if (([:len $hbClockDate] = 0) or ([:len $hbClockTime] = 0) or ([:typeof [:find $hbClockDate "1970"]] != "nil")) do={ :error ("Clock is not suitable for TLS validation (date=" . $hbClockDate . " time=" . $hbClockTime . "); HTTPS enrollment was not attempted") }
:local hbSerialNumber [/system routerboard get serial-number]
:local hbIdentity [/system identity get name]
:if ([:len $hbSerialNumber] = 0) do={ :error "Physical router serial is unavailable" }
:local hbResponseFile "${responseFile}"
:do { /file remove [find name=$hbResponseFile] } on-error={}
/tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/prepare" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("session_id=${sessionId}&preparation_token=${preparationToken}&serial=" . [:convert $hbSerialNumber to=url] . "&identity=" . [:convert $hbIdentity to=url] . "&model=" . [:convert $hbBoardName to=url] . "&firmware=" . [:convert $hbRouterOsVersion to=url] . "&routeros_version=" . [:convert $hbRouterOsVersion to=url]) dst-path=$hbResponseFile output=file mode=https check-certificate=yes
:local hbResponse [/file get [/file find name=$hbResponseFile] contents as-string]
:local hbVerifiedPosition [:find $hbResponse "# HOTBANDO-PREPARATION-VERIFIED-V1"]
:if (([:typeof $hbVerifiedPosition] = "nil") or ($hbVerifiedPosition != 0)) do={
  :local hbErrorPosition [:find $hbResponse "# HOTBANDO-ERROR-V1"]
  :if ([:typeof $hbErrorPosition] != "nil") do={ :put "HotBando rejected preparation:"; :put $hbResponse }
  :error "Server did not verify preparation; do not continue"
}
:do { /file remove [find name=$hbResponseFile] } on-error={}
:put "RB3011UiAS preparation verified by HotBando. Return to the admin page for Step 2."
}
`;
}

function generateRb3011RegistrationScript({ sessionId, registrationSecret, expectedSerial } = {}) {
    validateEnrollmentSessionId(sessionId);
    if (typeof registrationSecret !== 'string' || registrationSecret.length < 40) throw new Error('An active one-time registration credential is required');
    if (!expectedSerial || !String(expectedSerial).trim()) throw new Error('The intended router serial number is required');
    const responseFile = `hb-register-rb3011-${sessionId}.rsc`;
    return `{
# HOTBANDO RB3011UiAS REGISTRATION V1
${modelGuards()}
:local hbSerialNumber [/system routerboard get serial-number]
:if ([:len $hbSerialNumber] = 0) do={ :error "Physical router serial is unavailable" }
:local hbIdentity [/system identity get name]
:local hbResponseFile "${responseFile}"
${trustSetup()}
:do { /file remove [find name=$hbResponseFile] } on-error={}
/tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/register" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("session_id=${sessionId}&secret=${registrationSecret}&expected_serial=" . [:convert $hbSerialNumber to=url] . "&serial=" . [:convert $hbSerialNumber to=url] . "&identity=" . [:convert $hbIdentity to=url] . "&model=" . [:convert $hbBoardName to=url] . "&firmware=" . [:convert $hbRouterOsVersion to=url] . "&routeros_version=" . [:convert $hbRouterOsVersion to=url]) dst-path=$hbResponseFile mode=https check-certificate=yes
:local hbResponse [/file get [/file find name=$hbResponseFile] contents as-string]
:local hbVerifiedPosition [:find $hbResponse "# HOTBANDO-REGISTRATION-VERIFIED-V1"]
:if ([:typeof $hbVerifiedPosition] = "nil") do={ :error "Server did not confirm registration; check the admin page before retrying" }
:do { /import file-name=$hbResponseFile } on-error={ :error "Registration accepted but the pending polling script did not import" }
:do { /file remove [find name=$hbResponseFile] } on-error={}
:put "RB3011UiAS pending polling installed. Return to the admin page and verify registration."
}
`;
}

function serverWalledGardenRules() {
    const rules = [];
    if (!SERVER_PUBLIC_IS_IP) {
        rules.push(`/ip hotspot walled-garden add action=allow dst-host="${SERVER_PUBLIC_HOST}" comment="HotBando server"`);
        if (!/^www\./i.test(SERVER_PUBLIC_HOST)) {
            rules.push(`/ip hotspot walled-garden add action=allow dst-host="www.${SERVER_PUBLIC_HOST}" comment="HotBando server (www)"`);
        }
        const appHost = (() => { try { return new URL(PUBLIC_BASE_URL).hostname; } catch (e) { return ''; } })();
        if (appHost && appHost !== SERVER_PUBLIC_HOST && !/^www\./i.test(appHost)) {
            rules.push(`/ip hotspot walled-garden add action=allow dst-host="${appHost}" comment="HotBando portal"`);
        }
    } else {
        rules.push(`/ip hotspot walled-garden ip add action=accept dst-address=${SERVER_PUBLIC_HOST} comment="HotBando server IP"`);
    }
    return rules.join('\n');
}

function generateRb3011ProvisionScript({
    router = {}, routerID, assignedIp, credentials, configRevision = null, wireguard = {}, server = {}
} = {}) {
    if (!credentials?.heartbeatToken) throw new Error('Per-router heartbeat credential is required to generate the provisioning script');
    if (!routerID || !assignedIp) throw new Error('Router ID and assigned WireGuard IP are required');
    if (!wireguard?.routerPrivateKey || !wireguard?.serverPublicKey) throw new Error('WireGuard key material is required for RB3011UiAS provisioning');
    const serverTunnelIp = server.ip || '10.60.0.1';
    const serverEndpointHost = server.publicHost || server.endpointHost || SERVER_PUBLIC_HOST;
    const serverPort = Number(server.port) || 51820;
    const serverNetwork = server.networkCidr || '10.60.0.0/24';
    const expectedRevision = String(configRevision || crypto.createHash('sha256')
        .update(`${routerID}:${assignedIp}:${wireguard.serverPublicKey}`).digest('hex').slice(0, 16));
    const routerName = sanitize(router.router_name || routerID);
    const id = sanitize(routerID);
    const wgIp = sanitize(assignedIp);
    const box = sanitize(BOARD_NAME);

    return `# ============================================================================
# HotBando controlled configuration — ${box} only
# ether1 ISP WAN untouched; ether2 dedicated admin management; ether3-ether10 + sfp1 -> bridge-hotbando.
# Generated ${new Date().toISOString()} for ${id}, WG ${wgIp}
# No wireless/wifi command is emitted by this model-specific script.
# External APs on bridge-hotbando must broadcast these OPEN (no password) SSIDs:
#   2.4 GHz: ${wifiSsid.WIFI_SSID_2G}
#   5 GHz:   ${wifiSsid.WIFI_SSID_5G}
# ============================================================================
${modelGuards()}
${trustSetup()}
:local hbCheckErrors 0
:local hbCheckNames ""
:local hbDefaultRoutes [/ip route find where dst-address="0.0.0.0/0"]
:if ([:len $hbDefaultRoutes] = 0) do={ :error "HotBando requires an existing IPv4 default route; no configuration changed" }
:local hbActiveDefault false
:foreach hbRoute in=$hbDefaultRoutes do={ :if ([/ip route get $hbRoute disabled] = false and [/ip route get $hbRoute active] = true) do={ :set hbActiveDefault true } }
:if ($hbActiveDefault = false) do={ :error "HotBando requires an active IPv4 default route; no configuration changed" }
:if ([:len [/interface find where name="ether1"]] != 1) do={ :error "ether1 WAN is missing; no configuration changed" }
:if ([:len [/interface bridge find where name="bridge"]] != 1) do={ :error "Factory bridge is missing; no configuration changed" }
:if ([:len [/interface find where name="${MANAGEMENT_PORT}"]] != 1) do={ :error ("${MANAGEMENT_PORT} admin management port is missing; no configuration changed") }
:local hbClientPorts {${CLIENT_PORTS.map((port) => `"${port}"`).join(';')}}
:local hbMgmtBridgePorts [/interface bridge port find where interface="${MANAGEMENT_PORT}"]
:if ([:len $hbMgmtBridgePorts] > 1) do={ :error ("${MANAGEMENT_PORT} has multiple bridge memberships") }
:if ([:len $hbMgmtBridgePorts] = 1) do={
  :local hbMgmtBridgeId [:pick $hbMgmtBridgePorts 0]
  :local hbMgmtBridge [/interface bridge port get $hbMgmtBridgeId bridge]
  :local hbMgmtComment [/interface bridge port get $hbMgmtBridgeId comment]
  :if (($hbMgmtBridge = "bridge" and $hbMgmtComment = "defconf") or ($hbMgmtBridge = "bridge-hotbando" and $hbMgmtComment = "${CLIENT_PORT_COMMENT}")) do={
    :put ("${MANAGEMENT_PORT} is legacy-owned and will become the admin management port")
  } else={
    :error ("${MANAGEMENT_PORT} bridge membership is operator-owned; left unchanged")
  }
}
:local hbMgmtAddressConflicts [/ip address find where interface="${MANAGEMENT_PORT}" and comment!="${MGMT_ADDRESS_COMMENT}"]
:if ([:len $hbMgmtAddressConflicts] > 0) do={ :error ("${MANAGEMENT_PORT} has an operator-owned address; left unchanged") }
:local hbMgmtPoolConflicts [/ip pool find where name="${MGMT_POOL_NAME}" and comment!="${MGMT_POOL_COMMENT}"]
:if ([:len $hbMgmtPoolConflicts] > 0) do={ :error "Unowned ${MGMT_POOL_NAME} exists" }
:local hbMgmtDhcpConflicts [/ip dhcp-server find where name="${MGMT_DHCP_NAME}" and comment!="${MGMT_DHCP_COMMENT}"]
:if ([:len $hbMgmtDhcpConflicts] > 0) do={ :error "Unowned ${MGMT_DHCP_NAME} exists" }

# Ownership preflight — refuse to touch operator-owned resources.
:local hbHotspotBridges [/interface bridge find where name="bridge-hotbando"]
:if ([:len $hbHotspotBridges] > 1) do={ :error "Multiple bridge-hotbando bridges exist" }
:if ([:len $hbHotspotBridges] = 1 and [/interface bridge get $hbHotspotBridges comment] != "HotBando hotspot bridge") do={ :error "bridge-hotbando exists without HotBando ownership" }
:if ([:len [/interface bridge port find where interface="ether1" and bridge="bridge-hotbando"]] > 0) do={ :error "ether1 must remain the ISP WAN; left unchanged" }
:foreach hbClientPort in=$hbClientPorts do={
  :if ([:len [/interface find where name=$hbClientPort]] != 1) do={ :error ("HotBando client port " . $hbClientPort . " is missing; no configuration changed") }
  :local hbClientBridgePorts [/interface bridge port find where interface=$hbClientPort]
  :if ([:len $hbClientBridgePorts] > 1) do={ :error ($hbClientPort . " has multiple bridge memberships") }
  :if ([:len $hbClientBridgePorts] = 1) do={
    :local hbClientPortId [:pick $hbClientBridgePorts 0]
    :local hbClientBridge [/interface bridge port get $hbClientPortId bridge]
    :local hbClientComment [/interface bridge port get $hbClientPortId comment]
    :if ($hbClientBridge = "bridge-hotbando" and $hbClientComment = "${CLIENT_PORT_COMMENT}") do={
      :put ($hbClientPort . " is already HotBando-owned")
    } else={
      :if ($hbClientBridge != "bridge" or $hbClientComment != "defconf") do={ :error ($hbClientPort . " bridge membership is operator-owned; left unchanged") }
    }
  }
}
:local hbPoolConflicts [/ip pool find where name="hotbando-pool" and comment!="HotBando client pool"]
:if ([:len $hbPoolConflicts] > 0) do={ :error "Unowned hotbando-pool exists" }
:local hbDhcpConflicts [/ip dhcp-server find where name="hotbando-dhcp" and comment!="HotBando DHCP"]
:if ([:len $hbDhcpConflicts] > 0) do={ :error "Unowned hotbando-dhcp exists" }
:local hbHotspotConflicts [/ip hotspot find where name="hotbando-server" and interface!="bridge-hotbando"]
:if ([:len $hbHotspotConflicts] > 0) do={ :error "Unowned hotbando-server exists" }
:local hbWgInterfaces [/interface wireguard find where name="wg-hotbando"]
:if ([:len $hbWgInterfaces] > 1) do={ :error "Multiple wg-hotbando interfaces exist" }
:if ([:len $hbWgInterfaces] = 1) do={ :if ([/interface wireguard get $hbWgInterfaces comment] != "HotBando WG interface" and [/interface wireguard get $hbWgInterfaces public-key] != "${sanitize(wireguard.routerPublicKey || '')}") do={ :error "wg-hotbando exists without HotBando ownership" } }
:local hbAppliedMarkers [/file find where name="hotbando-config-applied.txt"]
:if ([:len $hbAppliedMarkers] > 1) do={ :error "Duplicate HotBando applied marker" }
:if ([:len $hbAppliedMarkers] = 1) do={
  :local hbMarkerText [/file get $hbAppliedMarkers contents as-string]
  :if ([:find $hbMarkerText "# HOTBANDO-CONFIG-APPLIED-V1"] != 0) do={ :error "hotbando-config-applied.txt is not HotBando-owned" }
  /file remove $hbAppliedMarkers
}
# A trailing comment can be lost when a long script is pasted into a terminal.
# Verify poller ownership from the installed event instead, then restore the
# canonical comment so later recovery scripts accept it too.
:local hbExistingPoll [/system scheduler find where name="hotbando-poll"]
:if ([:len $hbExistingPoll] > 1) do={ :error "Multiple hotbando-poll schedulers exist" }
:if ([:len $hbExistingPoll] = 1) do={
  :local hbPollComment [/system scheduler get $hbExistingPoll comment]
  :if ($hbPollComment = "HotBando poll v3") do={
    :put "hotbando-poll is already HotBando-owned"
  } else={
    :if ($hbPollComment != "") do={ :error "hotbando-poll exists without verified HotBando ownership" }
    :local hbPollEvent [/system scheduler get $hbExistingPoll on-event]
    :local hbPollIdentity "${sanitize(id)}"
    :local hbPollStatus "${PUBLIC_BASE_URL}/api/zero-touch/provision/status"
    :local hbPollProvision "/api/zero-touch/provision"
    :local hbPollCredential "${sanitize(credentials.pollToken || '')}"
    :if (([:typeof [:find $hbPollEvent $hbPollIdentity]] = "nil") or ([:typeof [:find $hbPollEvent $hbPollStatus]] = "nil") or ([:typeof [:find $hbPollEvent $hbPollProvision]] = "nil") or ([:typeof [:find $hbPollEvent $hbPollCredential]] = "nil") or ([:typeof [:find $hbPollEvent "check-certificate=yes"]] = "nil") or ([:typeof [:find $hbPollEvent "# HOTBANDO-PROVISION-V1"]] = "nil") or ([:typeof [:find $hbPollEvent "/import file-name="]] = "nil")) do={ :error "hotbando-poll exists without verified HotBando ownership" }
    /system scheduler set $hbExistingPoll comment="HotBando poll v3"
  }
}
:local hbExistingHeartbeat [/system scheduler find where name="hotbando-heartbeat"]
:if ([:len $hbExistingHeartbeat] > 1) do={ :error "Multiple hotbando-heartbeat schedulers exist" }
:if ([:len $hbExistingHeartbeat] = 1) do={
  :local hbHeartbeatComment [/system scheduler get $hbExistingHeartbeat comment]
  :if ($hbHeartbeatComment != "HotBando heartbeat v3" and $hbHeartbeatComment != "") do={ :error "hotbando-heartbeat exists without verified HotBando ownership" }
  :if ($hbHeartbeatComment = "") do={
    :local hbHeartbeatEvent [/system scheduler get $hbExistingHeartbeat on-event]
    :if ([:typeof [:find $hbHeartbeatEvent "/api/zero-touch/heartbeat"]] = "nil") do={ :error "hotbando-heartbeat exists without verified HotBando ownership" }
    /system scheduler set $hbExistingHeartbeat comment="HotBando heartbeat v3"
  }
}

# System identity and least-privilege API user.
/system identity set name="${routerName}"
${MIKROTIK_API_PASSWORD ? `:local hbApiGroup [/user group find where name="hotbando-api"]
:if ([:len $hbApiGroup] = 0) do={ /user group add name="hotbando-api" policy=read,write,api,rest-api skin=default } else={ /user group set $hbApiGroup policy=read,write,api,rest-api }
:local hbApiUser [/user find where name="hotbando-api"]
:if ([:len $hbApiUser] = 0) do={ /user add name="hotbando-api" group="hotbando-api" password="${sanitize(MIKROTIK_API_PASSWORD)}" comment="HotBando API (least privilege)" } else={ /user set $hbApiUser group="hotbando-api" password="${sanitize(MIKROTIK_API_PASSWORD)}" comment="HotBando API (least privilege)" }` : `# HotBando API user not created: MIKROTIK_API_PASSWORD is not configured`}

# Hotspot bridge + wired AP/client ports. ether1 WAN and ether2 management stay separate.
:if ([:len $hbHotspotBridges] = 0) do={ /interface bridge add name=bridge-hotbando disabled=no comment="HotBando hotspot bridge" }
:foreach hbClientPort in=$hbClientPorts do={
  :local hbClientBridgePorts [/interface bridge port find where interface=$hbClientPort]
  :if ([:len $hbClientBridgePorts] = 0) do={
    /interface bridge port add bridge="bridge-hotbando" interface=$hbClientPort comment="${CLIENT_PORT_COMMENT}"
  } else={
    /interface bridge port set $hbClientBridgePorts bridge="bridge-hotbando" comment="${CLIENT_PORT_COMMENT}"
  }
}

# Dedicated local admin/configuration port. It is never bridged to guests or WAN.
:if ([:len $hbMgmtBridgePorts] = 1) do={ /interface bridge port remove $hbMgmtBridgePorts }
:local hbMgmtAddress [/ip address find where interface="${MANAGEMENT_PORT}" and comment="${MGMT_ADDRESS_COMMENT}"]
:if ([:len $hbMgmtAddress] = 0) do={
  /ip address add address=${MGMT_IP}/${MGMT_PREFIX_LEN} interface="${MANAGEMENT_PORT}" network=${MGMT_NET_BASE} comment="${MGMT_ADDRESS_COMMENT}"
} else={
  /ip address set $hbMgmtAddress address=${MGMT_IP}/${MGMT_PREFIX_LEN} interface="${MANAGEMENT_PORT}" network=${MGMT_NET_BASE} comment="${MGMT_ADDRESS_COMMENT}"
}
:local hbMgmtPool [/ip pool find where name="${MGMT_POOL_NAME}"]
:if ([:len $hbMgmtPool] = 0) do={
  /ip pool add name="${MGMT_POOL_NAME}" ranges=${MGMT_DHCP_START}-${MGMT_DHCP_END} comment="${MGMT_POOL_COMMENT}"
} else={
  /ip pool set $hbMgmtPool ranges=${MGMT_DHCP_START}-${MGMT_DHCP_END} comment="${MGMT_POOL_COMMENT}"
}
:local hbMgmtDhcp [/ip dhcp-server find where name="${MGMT_DHCP_NAME}"]
:if ([:len $hbMgmtDhcp] = 0) do={
  /ip dhcp-server add name="${MGMT_DHCP_NAME}" interface="${MANAGEMENT_PORT}" address-pool="${MGMT_POOL_NAME}" lease-time=1h disabled=no comment="${MGMT_DHCP_COMMENT}"
} else={
  /ip dhcp-server set $hbMgmtDhcp interface="${MANAGEMENT_PORT}" address-pool="${MGMT_POOL_NAME}" lease-time=1h disabled=no comment="${MGMT_DHCP_COMMENT}"
}
/ip firewall filter remove [find comment="${MGMT_INPUT_COMMENT}"]
/ip firewall filter add chain=input in-interface="${MANAGEMENT_PORT}" src-address=${MGMT_CIDR} action=accept place-before=0 comment="${MGMT_INPUT_COMMENT}"
/ip firewall filter remove [find comment="${MGMT_ISOLATION_COMMENT}"]
/ip firewall filter add chain=forward in-interface="${MANAGEMENT_PORT}" out-interface="bridge-hotbando" action=drop place-before=0 comment="${MGMT_ISOLATION_COMMENT}"
/ip firewall filter add chain=forward in-interface="bridge-hotbando" src-address=${MGMT_CIDR} action=drop place-before=0 comment="${MGMT_ISOLATION_COMMENT}"

# WireGuard management tunnel.
:if ([:len $hbWgInterfaces] = 0) do={ /interface wireguard add name="wg-hotbando" listen-port=13231 private-key="${sanitize(wireguard.routerPrivateKey)}" comment="HotBando WG interface" } else={ /interface wireguard set $hbWgInterfaces listen-port=13231 private-key="${sanitize(wireguard.routerPrivateKey)}" comment="HotBando WG interface" }
:local hbServerPeer [/interface wireguard peers find where interface="wg-hotbando" and public-key="${sanitize(wireguard.serverPublicKey)}"]
:if ([:len $hbServerPeer] > 1) do={ :error "Multiple HotBando server peers exist" }
:if ([:len $hbServerPeer] = 0) do={ /interface wireguard peers add interface="wg-hotbando" public-key="${sanitize(wireguard.serverPublicKey)}" endpoint-address=${serverEndpointHost} endpoint-port=${serverPort} allowed-address=${serverTunnelIp}/32 persistent-keepalive=25s comment="HotBando WG peer" } else={ /interface wireguard peers set $hbServerPeer interface="wg-hotbando" endpoint-address=${serverEndpointHost} endpoint-port=${serverPort} allowed-address=${serverTunnelIp}/32 persistent-keepalive=25s comment="HotBando WG peer" }
:local hbWgAddress [/ip address find where comment="HotBando WG address"]
:if ([:len $hbWgAddress] = 0) do={ /ip address add address=${wgIp}/32 interface="wg-hotbando" comment="HotBando WG address" } else={ /ip address set $hbWgAddress address=${wgIp}/32 interface="wg-hotbando" }
:do { /ip route remove [find dst-address=${serverTunnelIp}/32 gateway="wg-hotbando"] } on-error={}
/ip route add dst-address=${serverTunnelIp}/32 gateway="wg-hotbando" comment="HotBando WG route"

# Firewall: tunnel, hotspot services, DNS, guest isolation.
/ip firewall filter remove [find comment="HotBando WG input udp"]
/ip firewall filter remove [find comment="HotBando WG input tunnel"]
/ip firewall filter remove [find comment="HotBando WG forward in"]
/ip firewall filter remove [find comment="HotBando WG forward out"]
/ip firewall filter add chain=input protocol=udp dst-port=13231 action=accept place-before=0 comment="HotBando WG input udp"
/ip firewall filter add chain=input in-interface="wg-hotbando" action=accept place-before=0 comment="HotBando WG input tunnel"
/ip firewall filter add chain=forward in-interface="wg-hotbando" action=accept comment="HotBando WG forward in"
/ip firewall filter add chain=forward out-interface="wg-hotbando" action=accept comment="HotBando WG forward out"
:do { /interface list member add list=LAN interface="wg-hotbando" comment="HotBando WG LAN" } on-error={}
:local hbLanNets "${serverNetwork}"
:foreach hbListMember in=[/interface list member find where list="LAN"] do={
  :local hbListInterface [/interface list member get $hbListMember interface]
  :foreach hbListAddress in=[/ip address find where interface=$hbListInterface] do={
    :local hbNetwork [/ip address get $hbListAddress network]
    :local hbAddress [/ip address get $hbListAddress address]
    :local hbSlash [:find $hbAddress "/"]
    :if ([:len $hbNetwork] > 0 and [:typeof $hbSlash] != "nil") do={ :set hbLanNets ($hbLanNets . "," . $hbNetwork . [:pick $hbAddress $hbSlash [:len $hbAddress]]) }
  }
}
:do { /ip service set [find name="telnet"] disabled=yes } on-error={}
:do { /ip service set [find name="ftp"] disabled=yes } on-error={}
:local hbWwwServices [/ip service find where name="www"]
:if ([:len $hbWwwServices] = 1) do={
  :local hbWwwAllowed [/ip service get $hbWwwServices address]
  :if ([:len $hbWwwAllowed] = 0 or $hbWwwAllowed = "0.0.0.0/0") do={ :do { /ip service set $hbWwwServices address=$hbLanNets } on-error={} }
}
:local hbApiServices [/ip service find where name="api"]
:if ([:len $hbApiServices] = 1) do={
  :local hbApiAllowed [/ip service get $hbApiServices address]
  :if ([:len $hbApiAllowed] = 0 or $hbApiAllowed = "0.0.0.0/0") do={ /ip service set $hbApiServices disabled=no address=$hbLanNets } else={
    :local hbTunnelAllowed false
    :foreach hbAllowedNet in=[:toarray $hbApiAllowed] do={ :if ($hbAllowedNet = "${serverNetwork}") do={ :set hbTunnelAllowed true } }
    :if ($hbTunnelAllowed = false) do={ /ip service set $hbApiServices disabled=no address=($hbApiAllowed . ",${serverNetwork}") } else={ /ip service set $hbApiServices disabled=no }
  }
}
/ip firewall nat remove [find comment="HotBando masquerade"]
/ip firewall nat add chain=srcnat src-address=${HOTSPOT_CIDR} action=masquerade comment="HotBando masquerade"
/ip firewall nat remove [find comment="HotBando http"]
/ip firewall nat remove [find comment="HotBando https"]
/ip firewall nat remove [find comment="HotBando dns" and dynamic=no]
/ip firewall nat add chain=dstnat protocol=udp dst-port=53 in-interface="bridge-hotbando" action=redirect to-ports=53 comment="HotBando dns"
/ip firewall nat add chain=dstnat protocol=tcp dst-port=53 in-interface="bridge-hotbando" action=redirect to-ports=53 comment="HotBando dns"
/ip firewall filter remove [find comment="HotBando DNS" and dynamic=no]
/ip firewall filter remove [find comment="HotBando DoT fast-fallback" and dynamic=no]
/ip firewall filter remove [find comment="HotBando DHCP" and dynamic=no]
/ip firewall filter remove [find comment="HotBando HotSpot input" and dynamic=no]
/ip firewall filter remove [find comment="HotBando ICMP" and dynamic=no]
/ip firewall filter remove [find comment="HotBando guest isolation" and dynamic=no]
/ip firewall filter remove [find comment="HotBando no-fasttrack" and dynamic=no]
/ip firewall filter add chain=input protocol=udp dst-port=53 in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando DNS"
/ip firewall filter add chain=input protocol=tcp dst-port=53 in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando DNS"
/ip firewall filter add chain=input protocol=tcp dst-port=853 in-interface="bridge-hotbando" action=reject reject-with=tcp-reset place-before=0 comment="HotBando DoT fast-fallback"
/ip firewall filter add chain=input protocol=udp dst-port=853 in-interface="bridge-hotbando" action=reject reject-with=icmp-port-unreachable place-before=0 comment="HotBando DoT fast-fallback"
/ip firewall filter add chain=forward in-interface="bridge-hotbando" hotspot=!auth protocol=tcp dst-port=853 action=reject reject-with=tcp-reset place-before=0 comment="HotBando DoT fast-fallback"
/ip firewall filter add chain=input protocol=udp dst-port=67,68 in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando DHCP"
/ip firewall filter add chain=input dst-address=${HOTSPOT_IP} protocol=tcp dst-port=80,443,64872-64875 in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando HotSpot input"
/ip firewall filter add chain=input protocol=icmp in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando ICMP"
/ip firewall filter add chain=forward in-interface="bridge-hotbando" dst-address=10.0.0.0/8 action=drop place-before=0 comment="HotBando guest isolation"
/ip firewall filter add chain=forward in-interface="bridge-hotbando" dst-address=172.16.0.0/12 action=drop place-before=0 comment="HotBando guest isolation"
/ip firewall filter add chain=forward in-interface="bridge-hotbando" dst-address=192.168.0.0/16 action=drop place-before=0 comment="HotBando guest isolation"
:local hbFtRules [/ip firewall filter find where chain="forward" and action="fasttrack-connection" and dynamic=no]
:if ([:len $hbFtRules] > 0) do={
  :local hbFt [:pick $hbFtRules 0]
  /ip firewall filter add chain=forward src-address=${HOTSPOT_CIDR} connection-state=established,related action=accept place-before=$hbFt comment="HotBando no-fasttrack"
  /ip firewall filter add chain=forward dst-address=${HOTSPOT_CIDR} connection-state=established,related action=accept place-before=$hbFt comment="HotBando no-fasttrack"
}

# Hotspot gateway, pool, DHCP, DNS and RADIUS.
:local hbHotspotAddress [/ip address find where comment="HotBando hotspot gateway"]
:if ([:len $hbHotspotAddress] = 0) do={ /ip address add address=${HOTSPOT_IP}/${HOTSPOT_PREFIX_LEN} interface="bridge-hotbando" network=${HOTSPOT_NET_BASE} comment="HotBando hotspot gateway" } else={ /ip address set $hbHotspotAddress address=${HOTSPOT_IP}/${HOTSPOT_PREFIX_LEN} interface="bridge-hotbando" network=${HOTSPOT_NET_BASE} }
:local hbPool [/ip pool find where name="hotbando-pool"]
:if ([:len $hbPool] = 0) do={ /ip pool add name="hotbando-pool" ranges=${HOTSPOT_NET_PREFIX}.100-${HOTSPOT_NET_PREFIX}.200 comment="HotBando client pool" } else={ /ip pool set $hbPool ranges=${HOTSPOT_NET_PREFIX}.100-${HOTSPOT_NET_PREFIX}.200 comment="HotBando client pool" }
:local hbDhcp [/ip dhcp-server find where name="hotbando-dhcp"]
:if ([:len $hbDhcp] = 0) do={ /ip dhcp-server add name="hotbando-dhcp" interface="bridge-hotbando" address-pool=hotbando-pool lease-time=1h disabled=no comment="HotBando DHCP" } else={ /ip dhcp-server set $hbDhcp interface="bridge-hotbando" address-pool=hotbando-pool lease-time=1h disabled=no comment="HotBando DHCP" }
:local hbDhcpNetwork [/ip dhcp-server network find where address="${HOTSPOT_CIDR}"]
:if ([:len $hbDhcpNetwork] = 0) do={ /ip dhcp-server network add address=${HOTSPOT_CIDR} gateway=${HOTSPOT_IP} dns-server=${HOTSPOT_IP} comment="HotBando DHCP network" } else={
  :if ([:len $hbDhcpNetwork] > 1) do={ :error "Multiple HotBando DHCP networks exist" }
  :if ([:tostr [/ip dhcp-server network get $hbDhcpNetwork gateway]] != "${HOTSPOT_IP}" or [:tostr [/ip dhcp-server network get $hbDhcpNetwork dns-server]] != "${HOTSPOT_IP}") do={ :error "Existing DHCP network conflicts with HotBando" }
}
:local hbDnsServers [/ip dns get servers]
:if ([:len $hbDnsServers] = 0) do={ /ip dns set allow-remote-requests=yes servers=${HOTSPOT_DNS} } else={
  :local hbDnsPresent false
  :foreach hbDnsServer in=[:toarray $hbDnsServers] do={ :if ($hbDnsServer = "${HOTSPOT_DNS}") do={ :set hbDnsPresent true } }
  :if ($hbDnsPresent = true) do={ /ip dns set allow-remote-requests=yes } else={ /ip dns set allow-remote-requests=yes servers=($hbDnsServers . ",${HOTSPOT_DNS}") }
}
/ip dns static remove [find comment="HotBando captive"]
:do { /ip dns static remove [find comment="HotBando DoH opt-out"]; /ip dns static add name="use-application-dns.net" type=NXDOMAIN comment="HotBando DoH opt-out" } on-error={}
:local hbProfile [/ip hotspot profile find where name="hotbando-profile"]
:if ([:len $hbProfile] = 0) do={ /ip hotspot profile add name="hotbando-profile" }
:set hbProfile [/ip hotspot profile find where name="hotbando-profile"]
/ip hotspot profile set $hbProfile login-by=http-pap,http-chap,mac html-directory=hotspot use-radius=yes radius-accounting=yes radius-interim-update=30s radius-mac-format=XX:XX:XX:XX:XX:XX hotspot-address=${HOTSPOT_IP} dns-name=""
:do { /ip hotspot profile set [find name="hotbando-profile"] mac-auth-mode=mac-as-username-and-password } on-error={}
:local hbHotspotServer [/ip hotspot find where name="hotbando-server"]
:if ([:len $hbHotspotServer] = 0) do={ /ip hotspot add name="hotbando-server" interface="bridge-hotbando" address-pool=hotbando-pool profile=hotbando-profile disabled=no } else={ /ip hotspot set $hbHotspotServer interface="bridge-hotbando" address-pool=hotbando-pool profile=hotbando-profile disabled=no }
/ip hotspot walled-garden remove [find comment="HotBando server" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando server (www)" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando portal" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando portal (www)" and dynamic=no]
/ip hotspot walled-garden ip remove [find comment="HotBando server IP"]
/ip hotspot walled-garden ip remove [find comment="HotBando DNS"]
${serverWalledGardenRules()}
/ip hotspot walled-garden ip add action=accept protocol=udp dst-port=53 comment="HotBando DNS"
/ip hotspot walled-garden ip add action=accept protocol=tcp dst-port=53 comment="HotBando DNS"
/ip hotspot walled-garden add action=allow dst-host="cdn.tailwindcss.com" comment="HotBando portal CSS"
/ip hotspot walled-garden add action=allow dst-host="fonts.googleapis.com" comment="HotBando portal fonts"
/ip hotspot walled-garden add action=allow dst-host="fonts.gstatic.com" comment="HotBando portal fonts"
/ip hotspot walled-garden add action=allow dst-host="cdnjs.cloudflare.com" comment="HotBando portal icons"
/ip hotspot walled-garden add action=allow dst-host="unpkg.com" comment="HotBando portal libs"
/ip hotspot walled-garden add action=allow dst-host="cdn.jsdelivr.net" comment="HotBando portal libs"
:local hbRadius [/radius find where comment="HotBando FreeRADIUS"]
:if ([:len $hbRadius] > 1) do={ :error "Multiple HotBando RADIUS entries exist" }
:if ([:len $hbRadius] = 0) do={ /radius add address=${serverTunnelIp} secret="${sanitize(RADIUS_SECRET)}" service=hotspot authentication-port=1812 accounting-port=1813 timeout=3000ms src-address=${wgIp} comment="HotBando FreeRADIUS" } else={ /radius set $hbRadius address=${serverTunnelIp} secret="${sanitize(RADIUS_SECRET)}" service=hotspot authentication-port=1812 accounting-port=1813 timeout=3000ms src-address=${wgIp} }
:local hbFreeProfile [/ip hotspot user profile find where name="hotbando-free"]
:if ([:len $hbFreeProfile] = 0) do={ /ip hotspot user profile add name="hotbando-free" }
/ip hotspot user profile set [find name="hotbando-free"] rate-limit="3M/3M 512K/512K 2000/2000" idle-timeout=30m session-timeout=2h add-mac-cookie=no
:local hbPaidProfile [/ip hotspot user profile find where name="hotbando-paid"]
:if ([:len $hbPaidProfile] = 0) do={ /ip hotspot user profile add name="hotbando-paid" }
/ip hotspot user profile set [find name="hotbando-paid"] rate-limit="12M/12M 1M/1M 5000/5000" idle-timeout=1h session-timeout=24h add-mac-cookie=no
:local hbVipProfile [/ip hotspot user profile find where name="hotbando-vip"]
:if ([:len $hbVipProfile] = 0) do={ /ip hotspot user profile add name="hotbando-vip" }
/ip hotspot user profile set [find name="hotbando-vip"] rate-limit="50M/50M 5M/5M 10000/10000" idle-timeout=2h session-timeout=168h add-mac-cookie=no
${HOTSPOT_ADMIN_PASSWORD ? `:local hbHotspotAdmin [/ip hotspot user find where name="admin"]
:if ([:len $hbHotspotAdmin] = 0) do={ /ip hotspot user add name="admin" password="${sanitize(HOTSPOT_ADMIN_PASSWORD)}" profile=hotbando-vip server=hotbando-server comment="HotBando admin" } else={ /ip hotspot user set $hbHotspotAdmin password="${sanitize(HOTSPOT_ADMIN_PASSWORD)}" profile=hotbando-vip server=hotbando-server comment="HotBando admin" }` : `# HotBando admin hotspot user not created: HOTSPOT_ADMIN_PASSWORD is not configured`}

# Captive portal redirect pages.
:delay 1
:do { /file remove hotspot/login.html } on-error={}
:local hbPortalUrl "${PUBLIC_BASE_URL}/hotspot?router_id=${id}&mac=\\$(mac)&ip=\\$(ip)"
:local hbLoginHtml "<html><head><meta charset='utf-8'><meta http-equiv='refresh' content='0;url=$hbPortalUrl'></head><body style='background:#0b0b12;color:#fff;font-family:sans-serif;text-align:center;padding:40px'><h2>HotBando WiFi</h2><a href='$hbPortalUrl' style='background:#FF7A30;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none'>Open HotBando</a><script>location.href='$hbPortalUrl';</script></body></html>"
/file add name="hotspot/login.html" contents=$hbLoginHtml
:local hbDashboardUrl "${PUBLIC_BASE_URL}/hotspot/dashboard?router_id=${id}&mac=\\$(mac)&ip=\\$(ip)"
:local hbDashboardHtml "<html><head><meta charset='utf-8'><meta http-equiv='refresh' content='0;url=$hbDashboardUrl'></head><body style='background:#0b0b12;color:#fff;font-family:sans-serif;text-align:center;padding:40px'><h2>HotBando Dashboard</h2><a href='$hbDashboardUrl' style='background:#FF7A30;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none'>Open Dashboard</a><script>location.href='$hbDashboardUrl';</script></body></html>"
:do { /file remove hotspot/status.html } on-error={}
/file add name="hotspot/status.html" contents=$hbDashboardHtml
:do { /file remove hotspot/alogin.html } on-error={}
/file add name="hotspot/alogin.html" contents=$hbDashboardHtml

# Post-conditions: anything unexpected restores client ports to the factory bridge.
:local hbFinalBridge [/interface bridge find where name="bridge-hotbando" and comment="HotBando hotspot bridge" and disabled=no]
:local hbFinalClientPorts 0
:foreach hbClientPort in=$hbClientPorts do={
  :if ([:len [/interface bridge port find where interface=$hbClientPort and bridge="bridge-hotbando" and comment="${CLIENT_PORT_COMMENT}"]] = 1 and [:len [/interface bridge port find where interface=$hbClientPort and bridge="bridge"]] = 0) do={
    :set hbFinalClientPorts ($hbFinalClientPorts + 1)
  }
}
:local hbWanOnHotspot [/interface bridge port find where interface="ether1" and bridge="bridge-hotbando"]
:local hbFinalMgmtBridgePorts [/interface bridge port find where interface="${MANAGEMENT_PORT}"]
:local hbFinalMgmtAddress [/ip address find where interface="${MANAGEMENT_PORT}" and address="${MGMT_IP}/${MGMT_PREFIX_LEN}" and comment="${MGMT_ADDRESS_COMMENT}"]
:local hbFinalMgmtPool [/ip pool find where name="${MGMT_POOL_NAME}" and comment="${MGMT_POOL_COMMENT}"]
:local hbFinalMgmtDhcp [/ip dhcp-server find where name="${MGMT_DHCP_NAME}" and interface="${MANAGEMENT_PORT}" and address-pool="${MGMT_POOL_NAME}" and disabled=no and comment="${MGMT_DHCP_COMMENT}"]
:local hbFinalMgmtInput [/ip firewall filter find where chain="input" in-interface="${MANAGEMENT_PORT}" action="accept" comment="${MGMT_INPUT_COMMENT}"]
:local hbFinalMgmtIsolation [/ip firewall filter find where chain="forward" comment="${MGMT_ISOLATION_COMMENT}"]
:local hbFinalAddress [/ip address find where interface="bridge-hotbando" and address="${HOTSPOT_IP}/${HOTSPOT_PREFIX_LEN}" and comment="HotBando hotspot gateway"]
:local hbFinalPool [/ip pool find where name="hotbando-pool" and comment="HotBando client pool"]
:local hbFinalDhcp [/ip dhcp-server find where name="hotbando-dhcp" and interface="bridge-hotbando" and address-pool="hotbando-pool" and disabled=no and comment="HotBando DHCP"]
:local hbFinalProfile [/ip hotspot profile find where name="hotbando-profile"]
:local hbFinalHotspot [/ip hotspot find where name="hotbando-server" and interface="bridge-hotbando" and address-pool="hotbando-pool" and profile="hotbando-profile" and disabled=no]
:local hbFinalMasquerade [/ip firewall nat find where comment="HotBando masquerade" and chain="srcnat" and src-address="${HOTSPOT_CIDR}" and action="masquerade"]
:local hbFinalDnsUdp [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and action="redirect" and to-ports="53" and dynamic=no]
:local hbFinalDnsTcp [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and protocol="tcp" and dst-port="53" and in-interface="bridge-hotbando" and action="redirect" and to-ports="53" and dynamic=no]
:local hbFinalRadius [/radius find where comment="HotBando FreeRADIUS" and address=${serverTunnelIp} and service="hotspot" and authentication-port="1812" and accounting-port="1813"]
:local hbFinalWg [/interface wireguard find where name="wg-hotbando" and disabled=no]
:local hbFinalPeer [/interface wireguard peers find where interface="wg-hotbando" and public-key="${sanitize(wireguard.serverPublicKey)}"]
:local hbFinalRouteCount 0
:foreach hbFinalRouteId in=[/ip route find where dst-address="0.0.0.0/0"] do={
  :if ([/ip route get $hbFinalRouteId disabled] = false and [/ip route get $hbFinalRouteId active] = true) do={ :set hbFinalRouteCount ($hbFinalRouteCount + 1) }
}
:if ([:len $hbFinalBridge] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " bridge") ; :log error "HB check: hotspot bridge" }
:if ($hbFinalClientPorts != [:len $hbClientPorts] or [:len $hbWanOnHotspot] > 0) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " ports=" . $hbFinalClientPorts . "/" . [:len $hbClientPorts] . ",wanHotspot=" . [:len $hbWanOnHotspot]) ; :log error ("HB check: client AP ports / ether1 WAN ports=" . $hbFinalClientPorts . "/" . [:len $hbClientPorts] . " wanHotspot=" . [:len $hbWanOnHotspot]) }
:if ([:len $hbFinalMgmtBridgePorts] != 0 or [:len $hbFinalMgmtAddress] != 1 or [:len $hbFinalMgmtPool] != 1 or [:len $hbFinalMgmtDhcp] != 1 or [:len $hbFinalMgmtInput] != 1 or [:len $hbFinalMgmtIsolation] != 2) do={
  :local hbMgmtDetail ("bridge=" . [:len $hbFinalMgmtBridgePorts] . ",address=" . [:len $hbFinalMgmtAddress] . ",pool=" . [:len $hbFinalMgmtPool] . ",dhcp=" . [:len $hbFinalMgmtDhcp] . ",input=" . [:len $hbFinalMgmtInput] . ",isolation=" . [:len $hbFinalMgmtIsolation])
  :set hbCheckErrors ($hbCheckErrors + 1)
  :set hbCheckNames ($hbCheckNames . " mgmt=" . $hbMgmtDetail)
  :log error ("HB check: admin management port " . $hbMgmtDetail)
}
:if ([:len $hbFinalAddress] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " address") ; :log error "HB check: hotspot address" }
:if ([:len $hbFinalPool] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " pool") ; :log error "HB check: pool" }
:if ([:len $hbFinalDhcp] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " dhcp") ; :log error "HB check: DHCP" }
:if ([:len $hbFinalProfile] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " profile") ; :log error "HB check: hotspot profile" }
:if ([:len $hbFinalHotspot] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " hotspot") ; :log error "HB check: hotspot server" }
:if ([:len $hbFinalMasquerade] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " masquerade") ; :log error "HB check: masquerade" }
:if ([:len $hbFinalDnsUdp] != 1 or [:len $hbFinalDnsTcp] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " dnsUdp=" . [:len $hbFinalDnsUdp] . "/dnsTcp=" . [:len $hbFinalDnsTcp]) ; :log error ("HB check: DNS redirect udp=" . [:len $hbFinalDnsUdp] . " tcp=" . [:len $hbFinalDnsTcp]) }
:if ([:len $hbFinalRadius] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " radius=" . [:len $hbFinalRadius]) ; :log error ("HB check: RADIUS count=" . [:len $hbFinalRadius]) }
:if ([:len $hbFinalWg] != 1 or [:len $hbFinalPeer] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " wg=" . [:len $hbFinalWg] . "/peer=" . [:len $hbFinalPeer]) ; :log error ("HB check: WireGuard wg=" . [:len $hbFinalWg] . " peer=" . [:len $hbFinalPeer]) }
:if ($hbFinalRouteCount = 0) do={ :set hbCheckErrors ($hbCheckErrors + 1); :set hbCheckNames ($hbCheckNames . " route=" . $hbFinalRouteCount) ; :log error ("HB check: default route count=" . $hbFinalRouteCount) }
:if ($hbCheckErrors > 0) do={
  :log error ("HB post-check detail: errors=" . $hbCheckErrors . " checks=" . $hbCheckNames . " ports=" . $hbFinalClientPorts . "/" . [:len $hbClientPorts] . " dnsUdp=" . [:len $hbFinalDnsUdp] . " dnsTcp=" . [:len $hbFinalDnsTcp] . " radius=" . [:len $hbFinalRadius] . " wg=" . [:len $hbFinalWg] . "/peer=" . [:len $hbFinalPeer] . " route=" . $hbFinalRouteCount)
  :foreach hbClientPort in=$hbClientPorts do={
    :do { /interface bridge port set [find interface=$hbClientPort and bridge="bridge-hotbando" and comment="${CLIENT_PORT_COMMENT}"] bridge="bridge" comment="defconf" } on-error={}
  }
  :do { /interface bridge port remove [find interface="${MANAGEMENT_PORT}"] } on-error={}
  :if ([:len [/interface bridge port find where interface="${MANAGEMENT_PORT}"]] = 0) do={
    :do { /interface bridge port add bridge="bridge" interface="${MANAGEMENT_PORT}" comment="defconf" } on-error={}
  }
  :do { /ip address remove [find comment="${MGMT_ADDRESS_COMMENT}"] } on-error={}
  :do { /ip dhcp-server remove [find name="${MGMT_DHCP_NAME}"] } on-error={}
  :do { /ip pool remove [find name="${MGMT_POOL_NAME}"] } on-error={}
  :do { /ip firewall filter remove [find comment="${MGMT_INPUT_COMMENT}"] } on-error={}
  :do { /ip firewall filter remove [find comment="${MGMT_ISOLATION_COMMENT}"] } on-error={}
  :error ("RB3011UiAS controlled configuration failed " . $hbCheckErrors . " post-check(s);" . $hbCheckNames . " — client AP ports and ${MANAGEMENT_PORT} were restored to the factory bridge")
}

# Watchdog + verified completion. Installed only after the post-checks pass.
/system scheduler remove [find name="hotbando-watchdog" comment="HotBando watchdog"]
/system scheduler add name="hotbando-watchdog" interval=2m on-event={
  :do { /ip hotspot set [find name="hotbando-server"] disabled=no } on-error={}
  :do { /radius enable [find comment="HotBando FreeRADIUS"] } on-error={}
  :do { /interface wireguard set [find name="wg-hotbando"] disabled=no } on-error={}
  :do { /ip service set [find name="api"] disabled=no } on-error={}
} comment="HotBando watchdog"
:local hbExpectedRevision "${sanitize(expectedRevision)}"
:do { /file remove [find name="hotbando-config-revision.txt"] } on-error={}
/file add name="hotbando-config-revision.txt" contents=$hbExpectedRevision
:do { /system scheduler remove [find name="hotbando-heartbeat"] } on-error={}
/system scheduler add name="hotbando-heartbeat" interval=2m start-time=startup on-event={
  :local hbHeartbeatCredential "${sanitize(credentials.heartbeatToken)}"
  :local hbHeartbeatRouter [:convert "${id}" to=url]
  :local hbHeartbeatRevision "${sanitize(expectedRevision)}"
  :do { /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/heartbeat" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("credential=" . [:convert $hbHeartbeatCredential to=url] . "&router_id=" . $hbHeartbeatRouter . "&setup_complete=1&config_revision=" . [:convert $hbHeartbeatRevision to=url]) mode=https keep-result=no check-certificate=yes } on-error={}
} comment="HotBando heartbeat v3"
:local hbHeartbeatIds [/system scheduler find where name="hotbando-heartbeat"]
:if ([:len $hbHeartbeatIds] != 1 or [/system scheduler get $hbHeartbeatIds comment] != "HotBando heartbeat v3") do={ :error "HotBando heartbeat scheduler verification failed" }
:do { /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/heartbeat" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("credential=" . [:convert "${sanitize(credentials.heartbeatToken)}" to=url] . "&router_id=" . [:convert "${id}" to=url] . "&setup_complete=1&config_revision=" . [:convert $hbExpectedRevision to=url]) mode=https keep-result=no check-certificate=yes } on-error={ :put "RB3011UiAS configuration applied; server will confirm after a fresh WireGuard handshake." }
/file add name="hotbando-config-applied.txt" contents="# HOTBANDO-CONFIG-APPLIED-V1"
:put "RB3011UiAS controlled configuration complete: ${id} ${wgIp}"
`;
}

module.exports = {
    BOARD_NAME,
    generateRb3011PreparationScript,
    generateRb3011RegistrationScript,
    generateRb3011ProvisionScript
};
