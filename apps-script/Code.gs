/**
 * THE MESS — MEAL 2027 · Code.gs
 * Server-side Web App entry point and automatic database provisioning.
 * Spreadsheet ID is stored exclusively in Script Properties (never hardcoded in frontend).
 */

var SPREADSHEET_PROPERTY_KEY = 'THE_MESS_SPREADSHEET_ID';
var LEGACY_SPREADSHEET_PROPERTY_KEY = 'MRINAL_MESS_SPREADSHEET_ID';
var MASTER_DB_TITLE = 'THE MESS — MEAL 2027 DATABASE';

function doGet() {
  var tpl = HtmlService.createTemplateFromFile('Index');
  return tpl
    .evaluate()
    .setTitle('THE MESS — MEAL 2027 · Smart Mess Management')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getSpreadsheet_() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty(SPREADSHEET_PROPERTY_KEY) || props.getProperty(LEGACY_SPREADSHEET_PROPERTY_KEY);
  if (!ssId) {
    return null;
  }
  if (!props.getProperty(SPREADSHEET_PROPERTY_KEY)) {
    props.setProperty(SPREADSHEET_PROPERTY_KEY, ssId);
  }
  return SpreadsheetApp.openById(ssId);
}

/**
 * Checks Script Properties for an existing database first.
 * Otherwise creates "THE MESS — MEAL 2027 DATABASE" with all 18 normalized sheets,
 * saves its Spreadsheet ID into server-side Script Properties, and never overwrites existing data.
 */
function initializeMasterDatabase_() {
  return withWriteLock_(function () {
    var existing = getSpreadsheet_();
    if (existing) {
      ensureAllTenSheets_(existing);
      return existing;
    }

    var ss = SpreadsheetApp.create(MASTER_DB_TITLE);
    PropertiesService.getScriptProperties().setProperty(SPREADSHEET_PROPERTY_KEY, ss.getId());
    ensureAllTenSheets_(ss);

    // Remove default blank Sheet1 if present and all 18 sheets exist
    var defSheet = ss.getSheetByName('Sheet1');
    if (defSheet && ss.getSheets().length > 1) {
      ss.deleteSheet(defSheet);
    }
    return ss;
  });
}

/**
 * Setup Wizard Step 1: Create or verify "THE MESS — MEAL 2027 DATABASE" without overwriting existing data.
 */
function apiCreateDatabase() {
  var existing = getSpreadsheet_();
  var ss = initializeMasterDatabase_();
  return {
    ok: true,
    alreadyExists: Boolean(existing),
    spreadsheetId: ss.getId(),
    spreadsheetTitle: ss.getName(),
    message: existing
      ? 'Existing database "' + ss.getName() + '" verified with all 18 sheets intact.'
      : 'Database "' + ss.getName() + '" created successfully.',
  };
}

function apiGetBootstrapStatus() {
  var ss = getSpreadsheet_();
  if (!ss) {
    return {
      ok: true,
      initialized: false,
      databaseInitialized: false,
      hasAdminAccount: false,
      spreadsheetTitle: '',
      brandName: 'THE MESS',
      tagline: 'MEAL 2027 · Smart Mess Management',
      maintenanceMode: false,
      maintenanceMessage: '',
    };
  }

  var usersSheet = ss.getSheetByName(SHEET_NAMES.USERS);
  var hasAdmin = false;
  if (usersSheet && usersSheet.getLastRow() > 1) {
    var rows = usersSheet.getRange(2, 1, usersSheet.getLastRow() - 1, 6).getValues();
    rows.forEach(function (r) {
      var role = String(r[3] || '').trim().toUpperCase();
      if (role === 'MASTER_ADMIN' && String(r[5] || '').indexOf('sha256k$') === 0) {
        hasAdmin = true;
      }
    });
  }
  var settings = getSettings_();

  return {
    ok: true,
    initialized: hasAdmin,
    databaseInitialized: true,
    spreadsheetTitle: ss.getName() || MASTER_DB_TITLE,
    hasAdminAccount: hasAdmin,
    brandName: settings.brandName || 'THE MESS',
    tagline: 'MEAL 2027 · Smart Mess Management',
    maintenanceMode: Boolean(settings.maintenanceMode),
    maintenanceMessage: settings.maintenanceMessage || '',
  };
}
