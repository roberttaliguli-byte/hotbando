/**
 * Model-aware script dispatch.
 *
 * A session created after the admin selects a model is bound to that model.
 * Every enrollment/configuration script is then produced from the matching
 * isolated generator. RB3011UiAS has its own generator with no radio commands.
 */

const models = require('./routerModels');
const rb3011 = require('./routerProvisionRb3011');

function generic() {
    // Lazily required to avoid a cycle: routerProvision dispatches through this
    // module at call time, after it has finished loading.
    return require('./routerProvision');
}

function generateModelPreparationScript(options = {}) {
    const model = models.resolveModel(options.modelId);
    if (model.scriptProfile === 'rb3011-wired-ap') {
        return rb3011.generateRb3011PreparationScript(options);
    }
    return generic().generatePreparationScript(options);
}

function generateModelRegistrationScript(options = {}) {
    const model = models.resolveModel(options.modelId);
    if (model.scriptProfile === 'rb3011-wired-ap') {
        return rb3011.generateRb3011RegistrationScript(options);
    }
    return generic().generateGenericRegistrationScript(options);
}

function generateModelProvisionScript(options = {}) {
    const requestedModel = options.modelId || options.router?.model;
    let model = null;
    try {
        model = models.resolveModel(requestedModel);
    } catch (_) {
        // Legacy/other boards keep their existing generic provisioning script.
        return generic().generateProvisionScript(options);
    }
    if (model.scriptProfile === 'rb3011-wired-ap') {
        return rb3011.generateRb3011ProvisionScript(options);
    }
    return generic().generateProvisionScript(options);
}

module.exports = {
    generateModelPreparationScript,
    generateModelRegistrationScript,
    generateModelProvisionScript
};
