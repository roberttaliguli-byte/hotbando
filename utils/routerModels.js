/**
 * Selectable MikroTik enrollment models.
 *
 * The admin MUST select one of these before an enrollment session is created.
 * The selected id is persisted on the session and gates every script the server
 * serves, so an operator cannot accidentally apply a generic script to a board
 * with different physical interfaces.
 */

const MODELS = Object.freeze({
    RB3011UiAS: Object.freeze({
        id: 'RB3011UiAS',
        label: 'MikroTik - RB3011UiAS',
        boardNames: Object.freeze(['RB3011UiAS']),
        boardName: 'RB3011UiAS',
        strictBoardMatch: true,
        scriptProfile: 'rb3011-wired-ap',
        minRouterOsVersion: '7.18',
        wanInterface: 'ether1',
        managementInterface: 'ether2',
        apInterface: 'bridge-hotbando',
        apInterfaces: Object.freeze(['ether3', 'ether4', 'ether5', 'ether6', 'ether7', 'ether8', 'ether9', 'ether10', 'sfp1']),
        lanBridge: 'bridge',
        hotspotBridge: 'bridge-hotbando',
        hasBuiltInWifi: false,
        summary: 'Supports RouterOS 7.18+.'
    }),
    'RB2011UiAS-2HnD': Object.freeze({
        id: 'RB2011UiAS-2HnD',
        label: 'MikroTik - RB2011UiAS-2HnD',
        boardNames: Object.freeze(['RB2011UiAS-2HnD']),
        boardName: 'RB2011UiAS-2HnD',
        strictBoardMatch: true,
        scriptProfile: 'rb2011-builtin-wifi',
        minRouterOsVersion: '7.19',
        wanInterface: 'ether1',
        managementInterface: null,
        apInterface: 'bridge-hotbando',
        apInterfaces: Object.freeze(['wlan1']),
        lanBridge: 'bridge',
        hotspotBridge: 'bridge-hotbando',
        hasBuiltInWifi: true,
        summary: 'Supports RouterOS 7.19+.'
    })
});

function listModels() {
    return Object.values(MODELS).map((model) => ({
        id: model.id,
        label: model.label,
        summary: model.summary,
        minRouterOsVersion: model.minRouterOsVersion,
        wanInterface: model.wanInterface,
        managementInterface: model.managementInterface || null,
        apInterface: model.apInterface,
        apInterfaces: model.apInterfaces ? [...model.apInterfaces] : [],
        lanBridge: model.lanBridge,
        hasBuiltInWifi: model.hasBuiltInWifi
    }));
}

function resolveModel(value) {
    const requested = String(value || '').trim();
    if (!requested) throw new TypeError('Select a MikroTik model before starting enrollment');
    const match = Object.values(MODELS).find((model) =>
        model.id.toLowerCase() === requested.toLowerCase() || model.id.toLowerCase() === requested.toLowerCase().replace(/[\s_-]/g, ''));
    if (!match) throw new TypeError('Unsupported MikroTik model; choose a model from the enrollment list');
    return match;
}

function modelForBoardName(boardName) {
    const reported = String(boardName || '').trim();
    const match = Object.values(MODELS).find((model) =>
        model.boardNames.some((name) => name.toLowerCase() === reported.toLowerCase()));
    if (!match) {
        const error = new TypeError('Router board-name does not match the selected enrollment model');
        error.code = 'HB_MODEL_MISMATCH';
        throw error;
    }
    return match;
}

function matchesSelectedModel(selectedModelId, reportedBoardName) {
    if (!selectedModelId) return true;
    let selected;
    try {
        selected = resolveModel(selectedModelId);
    } catch (_) {
        return false;
    }
    const reported = String(reportedBoardName || '').trim();
    if (!reported) return false;
    return selected.boardNames.some((name) => name.toLowerCase() === reported.toLowerCase())
        || selected.id.toLowerCase() === reported.toLowerCase();
}

function hasRequiredRouterOsVersion(version, model) {
    const match = String(version || '').trim().match(/^(\d+)\.(\d+)/);
    if (!match) return false;
    const minimum = String(model?.minRouterOsVersion || '7.19').match(/^(\d+)\.(\d+)/);
    if (!minimum) return false;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const minMajor = Number(minimum[1]);
    const minMinor = Number(minimum[2]);
    return major > minMajor || (major === minMajor && minor >= minMinor);
}

module.exports = {
    MODELS,
    listModels,
    resolveModel,
    modelForBoardName,
    matchesSelectedModel,
    hasRequiredRouterOsVersion
};
