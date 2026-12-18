/**
 * Isolated, controlled provisioning scripts for RB3011UiAS.
 *
 * This model has NO built-in radio. The wired AP attaches to ether2, which is
 * moved out of the factory bridge into bridge-hotbando. ether1 remains the
 * untouched DHCP WAN; ether3-ether10 and sfp1 remain on the factory bridge.
 * No /interface wireless or /interface wifi command is emitted here.
 */

const crypto = require('crypto');
const { getPublicBaseUrl } = require('./publicBaseUrl');

const PUBLIC_BASE_URL = getPublicBaseUrl();
const SERVER_PUBLIC_HOST = process.env.SERVER_PUBLIC_HOST || process.env.SERVER_PUBLIC_IP || 'hotbandowifi.online';
const SERVER_PUBLIC_IS_IP = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(SERVER_PUBLIC_HOST);
const RADIUS_SECRET = process.env.RADIUS_SECRET || '';
const MIKROTIK_API_PASSWORD = process.env.MIKROTIK_API_PASSWORD || '';
const HOTSPOT_ADMIN_PASSWORD = process.env.HOTSPOT_ADMIN_PASSWORD || '';
const DEFAULT_SSID = process.env.DEFAULT_SSID || 'HotBando-Free-WiFi';
const HOTSPOT_IP = process.env.HOTSPOT_IP || '10.5.50.1';
const HOTSPOT_NET_RAW = process.env.HOTSPOT_SUBNET || '10.5.50.0/24';
const HOTSPOT_CIDR = HOTSPOT_NET_RAW.includes('/') ? HOTSPOT_NET_RAW : `${HOTSPOT_NET_RAW}/24`;
const [HOTSPOT_NET_BASE, HOTSPOT_PREFIX_LEN] = HOTSPOT_CIDR.split('/');
const HOTSPOT_NET_PREFIX = HOTSPOT_NET_BASE.replace(/\.\d+$/, '');
const HOTSPOT_DNS = process.env.HOTSPOT_DNS || '8.8.8.8';
const BOARD_NAME = 'RB3011UiAS';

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
:local hbOsMajor [:tonum [:pick $hbRouterOsVersion 0 1]]
:local hbOsMinor [:tonum [:pick $hbRouterOsVersion 2 4]]
:if ($hbOsMajor < 7 or ($hbOsMajor = 7 and $hbOsMinor < 19)) do={ :error "RouterOS 7.19 or newer is required for certificate-verified enrollment; upgrade this ${BOARD_NAME} first." }`;
}

// RouterOS 7.19/7.20 use builtin-trust-anchors; 7.21+ replaced it with
// builtin-trust-store. Try the old property first and fail closed if neither
// can be enabled, so HTTPS enrollment never falls back to an unverified peer.
function trustSetup() {
    return `:do { /certificate/settings/set builtin-trust-anchors=trusted } on-error={
  :do { /certificate/settings/set builtin-trust-store=all } on-error={ :error "HotBando could not enable RouterOS built-in CA trust; certificate-verified enrollment is unavailable" }
}`;
}

function generateRb3011PreparationScript({ sessionId, preparationToken } = {}) {
    validateEnrollmentSessionId(sessionId);
    if (typeof preparationToken !== 'string' || preparationToken.length < 32) throw new Error('A preparation token is required');
    const responseFile = `hb-prep-rb3011-${sessionId}.txt`;
    return `# HOTBANDO RB3011UiAS PREPARATION V1
# Read-only identity check plus trust/clock initialization. Save as .rsc and
# import it in WebFig. Do not paste it line by line into a terminal.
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
    :if (($hbNtpStatus = "synchronized") and ([:len $hbNtpServer] > 0) and ($hbNtpServer != "127.127.1.0")) do={
      :set hbNtpReady true
    } else={
      :delay 1s
    }
  }
}
:if ($hbNtpReady = false) do={ :error ("NTP synchronization timed out after 180 seconds; status=" . [/system ntp client get status] . "; HTTPS enrollment was not attempted") }
:local hbClockDate [/system clock get date]
:local hbClockTime [/system clock get time]
:if ([:len $hbClockDate] = 0 or [:len $hbClockTime] = 0 or [:find $hbClockDate "1970"] != nil) do={ :error "Clock is not suitable for TLS validation; HTTPS enrollment was not attempted" }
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
`;
}

function generateRb3011RegistrationScript({ sessionId, registrationSecret, expectedSerial } = {}) {
    validateEnrollmentSessionId(sessionId);
    if (typeof registrationSecret !== 'string' || registrationSecret.length < 40) throw new Error('An active one-time registration credential is required');
    if (!expectedSerial || !String(expectedSerial).trim()) throw new Error('The intended router serial number is required');
    const responseFile = `hb-register-rb3011-${sessionId}.rsc`;
    return `# HOTBANDO RB3011UiAS REGISTRATION V1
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
    const serverIp = server.ip || SERVER_PUBLIC_HOST;
    const serverPort = Number(server.port) || 51820;
    const serverNetwork = server.networkCidr || '10.7.0.0/16';
    const expectedRevision = String(configRevision || crypto.createHash('sha256')
        .update(`${routerID}:${assignedIp}:${wireguard.serverPublicKey}`).digest('hex').slice(0, 16));
    const routerName = sanitize(router.router_name || routerID);
    const id = sanitize(routerID);
    const wgIp = sanitize(assignedIp);
    const box = sanitize(BOARD_NAME);

    return `# ============================================================================
# HotBando controlled configuration — ${box} only
# Dedicated wired AP: ether2 -> bridge-hotbando. WAN ether1 is untouched.
# Generated ${new Date().toISOString()} for ${id}, WG ${wgIp}
# No wireless/wifi command is emitted by this model-specific script.
# ============================================================================
${modelGuards()}
${trustSetup()}
:local hbCheckErrors 0
:local hbDefaultRoutes [/ip route find where dst-address="0.0.0.0/0"]
:if ([:len $hbDefaultRoutes] = 0) do={ :error "HotBando requires an existing IPv4 default route; no configuration changed" }
:local hbActiveDefault false
:foreach hbRoute in=$hbDefaultRoutes do={ :if ([/ip route get $hbRoute disabled] = false and [/ip route get $hbRoute active] = true) do={ :set hbActiveDefault true } }
:if ($hbActiveDefault = false) do={ :error "HotBando requires an active IPv4 default route; no configuration changed" }
:if ([:len [/interface find where name="ether1"]] != 1) do={ :error "ether1 WAN is missing; no configuration changed" }
:if ([:len [/interface find where name="ether2"]] != 1) do={ :error "ether2 wired AP port is missing; no configuration changed" }
:if ([:len [/interface bridge find where name="bridge"]] != 1) do={ :error "Factory bridge is missing; no configuration changed" }

# Ownership preflight — refuse to touch operator-owned resources.
:local hbHotspotBridges [/interface bridge find where name="bridge-hotbando"]
:if ([:len $hbHotspotBridges] > 1) do={ :error "Multiple bridge-hotbando bridges exist" }
:if ([:len $hbHotspotBridges] = 1 and [/interface bridge get $hbHotspotBridges comment] != "HotBando hotspot bridge") do={ :error "bridge-hotbando exists without HotBando ownership" }
:local hbEther2BridgePorts [/interface bridge port find where interface="ether2"]
:if ([:len $hbEther2BridgePorts] > 1) do={ :error "ether2 has multiple bridge memberships" }
:local hbEther2MoveRequired false
:if ([:len $hbEther2BridgePorts] = 1) do={
  :local hbE2Port [:pick $hbEther2BridgePorts 0]
  :local hbE2Bridge [/interface bridge port get $hbE2Port bridge]
  :local hbE2Comment [/interface bridge port get $hbE2Port comment]
  :if ($hbE2Bridge = "bridge-hotbando" and $hbE2Comment = "HotBando wired AP port") do={
    :put "ether2 is already HotBando-owned"
  } else={
    :if ($hbE2Bridge = "bridge" and $hbE2Comment = "defconf") do={
      :set hbEther2MoveRequired true
    } else={ :error "ether2 bridge membership is operator-owned; left unchanged" }
  }
} else={ :set hbEther2MoveRequired true }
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
:local hbForeignPoll [/system scheduler find where name="hotbando-poll" and comment!="HotBando poll v3"]
:if ([:len $hbForeignPoll] > 0) do={ :error "hotbando-poll exists without verified HotBando ownership" }
:local hbForeignHeartbeat [/system scheduler find where name="hotbando-heartbeat" and comment!="HotBando heartbeat v3"]
:if ([:len $hbForeignHeartbeat] > 0) do={ :error "hotbando-heartbeat exists without verified HotBando ownership" }

# System identity and least-privilege API user.
/system identity set name="${routerName}"
${MIKROTIK_API_PASSWORD ? `:local hbApiGroup [/user group find where name="hotbando-api"]
:if ([:len $hbApiGroup] = 0) do={ /user group add name="hotbando-api" policy=read,write,api,rest-api skin=default } else={ /user group set $hbApiGroup policy=read,write,api,rest-api }
:local hbApiUser [/user find where name="hotbando-api"]
:if ([:len $hbApiUser] = 0) do={ /user add name="hotbando-api" group="hotbando-api" password="${sanitize(MIKROTIK_API_PASSWORD)}" comment="HotBando API (least privilege)" } else={ /user set $hbApiUser group="hotbando-api" password="${sanitize(MIKROTIK_API_PASSWORD)}" comment="HotBando API (least privilege)" }` : `# HotBando API user not created: MIKROTIK_API_PASSWORD is not configured`}

# Hotspot bridge + dedicated ether2 AP port. ether3-ether10 and sfp1 are never moved.
:if ([:len $hbHotspotBridges] = 0) do={ /interface bridge add name=bridge-hotbando disabled=no comment="HotBando hotspot bridge" }
:if ($hbEther2MoveRequired = true) do={
  :if ([:len $hbEther2BridgePorts] = 0) do={ /interface bridge port add bridge="bridge-hotbando" interface="ether2" comment="HotBando wired AP port" } else={ /interface bridge port set $hbEther2BridgePorts bridge="bridge-hotbando" comment="HotBando wired AP port" }
}

# WireGuard management tunnel.
:if ([:len $hbWgInterfaces] = 0) do={ /interface wireguard add name="wg-hotbando" listen-port=13231 private-key="${sanitize(wireguard.routerPrivateKey)}" comment="HotBando WG interface" } else={ /interface wireguard set $hbWgInterfaces listen-port=13231 private-key="${sanitize(wireguard.routerPrivateKey)}" comment="HotBando WG interface" }
:local hbServerPeer [/interface wireguard peers find where interface="wg-hotbando" and public-key="${sanitize(wireguard.serverPublicKey)}"]
:if ([:len $hbServerPeer] > 1) do={ :error "Multiple HotBando server peers exist" }
:if ([:len $hbServerPeer] = 0) do={ /interface wireguard peers add interface="wg-hotbando" public-key="${sanitize(wireguard.serverPublicKey)}" endpoint-address=${serverIp} endpoint-port=${serverPort} allowed-address=${serverIp}/32 persistent-keepalive=25s comment="HotBando WG peer" } else={ /interface wireguard peers set $hbServerPeer interface="wg-hotbando" endpoint-address=${serverIp} endpoint-port=${serverPort} allowed-address=${serverIp}/32 persistent-keepalive=25s comment="HotBando WG peer" }
:local hbWgAddress [/ip address find where comment="HotBando WG address"]
:if ([:len $hbWgAddress] = 0) do={ /ip address add address=${wgIp}/32 interface="wg-hotbando" comment="HotBando WG address" } else={ /ip address set $hbWgAddress address=${wgIp}/32 interface="wg-hotbando" }
:do { /ip route remove [find dst-address=${serverIp}/32 gateway="wg-hotbando"] } on-error={}
/ip route add dst-address=${serverIp}/32 gateway="wg-hotbando" comment="HotBando WG route"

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
/ip firewall filter remove [find comment="HotBando DHCP" and dynamic=no]
/ip firewall filter remove [find comment="HotBando HotSpot input" and dynamic=no]
/ip firewall filter remove [find comment="HotBando ICMP" and dynamic=no]
/ip firewall filter remove [find comment="HotBando guest isolation" and dynamic=no]
/ip firewall filter add chain=input protocol=udp dst-port=53 in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando DNS"
/ip firewall filter add chain=input protocol=tcp dst-port=53 in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando DNS"
/ip firewall filter add chain=input protocol=udp dst-port=67,68 in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando DHCP"
/ip firewall filter add chain=input dst-address=${HOTSPOT_IP} protocol=tcp dst-port=80,443,64872-64875 in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando HotSpot input"
/ip firewall filter add chain=input protocol=icmp in-interface="bridge-hotbando" action=accept place-before=0 comment="HotBando ICMP"
/ip firewall filter add chain=forward in-interface="bridge-hotbando" dst-address=10.0.0.0/8 action=drop place-before=0 comment="HotBando guest isolation"
/ip firewall filter add chain=forward in-interface="bridge-hotbando" dst-address=172.16.0.0/12 action=drop place-before=0 comment="HotBando guest isolation"
/ip firewall filter add chain=forward in-interface="bridge-hotbando" dst-address=192.168.0.0/16 action=drop place-before=0 comment="HotBando guest isolation"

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
:if ([:len $hbRadius] = 0) do={ /radius add address=${serverIp} secret="${sanitize(RADIUS_SECRET)}" service=hotspot authentication-port=1812 accounting-port=1813 timeout=3000ms src-address=${wgIp} comment="HotBando FreeRADIUS" } else={ /radius set $hbRadius address=${serverIp} secret="${sanitize(RADIUS_SECRET)}" service=hotspot authentication-port=1812 accounting-port=1813 timeout=3000ms src-address=${wgIp} }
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

# Post-conditions: anything unexpected restores ether2 to the factory bridge.
:local hbFinalBridge [/interface bridge find where name="bridge-hotbando" and comment="HotBando hotspot bridge" and disabled=no]
:local hbFinalEther2 [/interface bridge port find where interface="ether2" and bridge="bridge-hotbando" and comment="HotBando wired AP port"]
:local hbFactoryEther2 [/interface bridge port find where interface="ether2" and bridge="bridge"]
:local hbFinalAddress [/ip address find where interface="bridge-hotbando" and address="${HOTSPOT_IP}/${HOTSPOT_PREFIX_LEN}" and comment="HotBando hotspot gateway"]
:local hbFinalPool [/ip pool find where name="hotbando-pool" and comment="HotBando client pool"]
:local hbFinalDhcp [/ip dhcp-server find where name="hotbando-dhcp" and interface="bridge-hotbando" and address-pool="hotbando-pool" and disabled=no and comment="HotBando DHCP"]
:local hbFinalProfile [/ip hotspot profile find where name="hotbando-profile"]
:local hbFinalHotspot [/ip hotspot find where name="hotbando-server" and interface="bridge-hotbando" and address-pool="hotbando-pool" and profile="hotbando-profile" and disabled=no]
:local hbFinalMasquerade [/ip firewall nat find where comment="HotBando masquerade" and chain="srcnat" and src-address="${HOTSPOT_CIDR}" and action="masquerade"]
:local hbFinalDnsUdp [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and action="redirect" and to-ports="53" and dynamic=no and invalid=no]
:local hbFinalDnsTcp [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and protocol="tcp" and dst-port="53" and in-interface="bridge-hotbando" and action="redirect" and to-ports="53" and dynamic=no and invalid=no]
:local hbFinalRadius [/radius find where comment="HotBando FreeRADIUS" and address=${serverIp} and service="hotspot" and authentication-port="1812" and accounting-port="1813"]
:local hbFinalWg [/interface wireguard find where name="wg-hotbando" and disabled=no]
:local hbFinalPeer [/interface wireguard peers find where interface="wg-hotbando" and public-key="${sanitize(wireguard.serverPublicKey)}"]
:local hbFinalRoute [/ip route find where dst-address="0.0.0.0/0" and disabled=no and active=yes]
:if ([:len $hbFinalBridge] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: hotspot bridge" }
:if ([:len $hbFinalEther2] != 1 or [:len $hbFactoryEther2] != 0) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: ether2 AP port" }
:if ([:len $hbFinalAddress] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: hotspot address" }
:if ([:len $hbFinalPool] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: pool" }
:if ([:len $hbFinalDhcp] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: DHCP" }
:if ([:len $hbFinalProfile] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: hotspot profile" }
:if ([:len $hbFinalHotspot] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: hotspot server" }
:if ([:len $hbFinalMasquerade] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: masquerade" }
:if ([:len $hbFinalDnsUdp] != 1 or [:len $hbFinalDnsTcp] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: DNS redirect" }
:if ([:len $hbFinalRadius] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: RADIUS" }
:if ([:len $hbFinalWg] != 1 or [:len $hbFinalPeer] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: WireGuard" }
:if ([:len $hbFinalRoute] = 0) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error "HB check: default route" }
:foreach hbLanPort in={"ether3";"ether4";"ether5";"ether6";"ether7";"ether8";"ether9";"ether10";"sfp1"} do={
  :if ([:len [/interface bridge port find where interface=$hbLanPort and bridge="bridge"]] != 1) do={ :set hbCheckErrors ($hbCheckErrors + 1); :log error ("HB check: LAN port " . $hbLanPort) }
}
:if ($hbCheckErrors > 0) do={
  :if ($hbEther2MoveRequired = true) do={ :do { /interface bridge port set [find interface="ether2" and bridge="bridge-hotbando" and comment="HotBando wired AP port"] bridge="bridge" comment="defconf" } on-error={} }
  :error ("RB3011UiAS controlled configuration failed " . $hbCheckErrors . " post-check(s); ether2 was restored to the factory bridge")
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
/system scheduler remove [find name="hotbando-heartbeat" comment="HotBando heartbeat v3"]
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
