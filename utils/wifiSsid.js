/**
 * HotBando branded open WiFi identity.
 *
 * All MikroTik model generators broadcast the same two password-free SSIDs:
 *   2.4 GHz radio(s) -> ༺ HOTBANDO 🔥🔥🔥 2G༻⫷⫸
 *   5/6 GHz radio(s)  -> ༺ HOTBANDO 🔥🔥🔥 5G༻⫷⫸
 *
 * Clients land directly on the HotBando HotSpot/captive portal with no Wi-Fi
 * password; the single `ssid` DB column stores the primary 2G name for display.
 */

const WIFI_SSID_2G = '༺ HOTBANDO 🔥🔥🔥 2G༻⫷⫸';
const WIFI_SSID_5G = '༺ HOTBANDO 🔥🔥🔥 5G༻⫷⫸';
const DEFAULT_SSID = WIFI_SSID_2G;
const OPEN_PROFILE_NAME = 'hotbando-open';

function isFiveGhzRadio(radio = {}) {
    const band = String(radio.band || radio['configuration.band'] || radio['configuration-band'] || '').toLowerCase();
    const frequency = Number(radio.frequency);
    if (band.includes('5ghz') && !band.includes('2ghz') && !band.includes('2.4') && !band.includes('2 ghz')) return true;
    if (band.includes('5 ghz') && !band.includes('2.4') && !band.includes('2 ghz')) return true;
    if (band.includes('6ghz') && !band.includes('2ghz') && !band.includes('2.4') && !band.includes('2 ghz')) return true;
    if (Number.isFinite(frequency) && frequency >= 4900) return true;
    return false;
}

function ssidForRadio(radio) {
    return isFiveGhzRadio(radio) ? WIFI_SSID_5G : WIFI_SSID_2G;
}

// Shared RouterOS variables emitted once near the top of provisioning scripts.
// hbSsidForBand returns the 5/6G SSID for 5/6 GHz-only radios, otherwise 2G.
const routerOsSsidVariables = `:local hbSsid2G "${WIFI_SSID_2G}"
:local hbSsid5G "${WIFI_SSID_5G}"
:local hbOpenProfileName "${OPEN_PROFILE_NAME}"
:local hbSsidForBand do={
  :local hbB [:tolower "$1"]
  :if ([:find $hbB "5"] != nil or [:find $hbB "6"] != nil) do={ :if ([:find $hbB "2"] = nil) do={ :return $3 } }
  :local hbF [:tonum "$2"]
  :if ([:typeof $hbF] = "num" and $hbF > 4900) do={ :return $3 }
  :return $4
}
:if ($hbHasLegacyWirelessMenu) do={
  :local hbOpenSec [/interface wireless security-profiles find where name=$hbOpenProfileName]
  :do { /interface wireless security-profiles set $hbOpenSec mode=none authentication-types="" } on-error={ /interface wireless security-profiles add name=$hbOpenProfileName mode=none authentication-types="" comment="HotBando open" }
}`;

// Picks the 2G or 5G SSID for the current radio ($w) using its band and
// operating frequency; dual-band/2.4 GHz radios default to the 2G SSID.
function routerOsChooseSsid(menu) {
    const path = String(menu || '').trim().replace(/^\/+/, '').replace(/\//g, ' ');
    const command = `/${path}`;
    const bandProps = menu === '/interface/wifi'
        ? ['configuration.band', 'band']
        : ['band'];
    const bandReads = bandProps.map((prop) => `:do { :set hbBand [:tostr [${command} get $w ${prop}]] } on-error={}`).join(' ');
    return `:local hbBand ""
    ${bandReads}
    :local hbFreq ""
    :do { :set hbFreq [:tostr [${command} get $w frequency]] } on-error={}
    :local hbSsid [$hbSsidForBand $hbBand $hbFreq $hbSsid5G $hbSsid2G]`;
}

module.exports = {
    WIFI_SSID_2G,
    WIFI_SSID_5G,
    DEFAULT_SSID,
    OPEN_PROFILE_NAME,
    isFiveGhzRadio,
    ssidForRadio,
    routerOsSsidVariables,
    routerOsChooseSsid
};
