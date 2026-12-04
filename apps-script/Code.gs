/**
 * MRINAL MESS — Code.gs
 * Server-side Web App entry point and automatic Master Database provisioning.
 * Spreadsheet ID is stored exclusively in Script Properties (never hardcoded in frontend).
 */

var SPREADSHEET_PROPERTY_KEY = 'MRINAL_MESS_SPREADSHEET_ID';
var MASTER_DB_TITLE = 'MRINAL MESS — MASTER DATABASE';

function doGet() {
  var tpl = HtmlService.createTemplateFromFile('Index');
  return tpl
    .evaluate()
    .setTitle('MRINAL MESS — Private Mess Platform')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getSpreadsheet_() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty(SPREADSHEET_PROPERTY_KEY);
  if (!ssId) {
    return null;
  }
  return SpreadsheetApp.openById(ssId);
}

/**
 * Automatically creates "MRINAL MESS — MASTER DATABASE" with all 15 normalized sheets,
 * saves its Spreadsheet ID into server-side Script Properties, and seeds initial members.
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

    // Remove default blank Sheet1 if present and all 15 sheets exist
    var defSheet = ss.getSheetByName('Sheet1');
    if (defSheet && ss.getSheets().length > 1) {
      ss.deleteSheet(defSheet);
    }
    return ss;
  });
}

function apiGetBootstrapStatus() {
  var ss = getSpreadsheet_();
  if (!ss) {
    return {
      ok: true,
      databaseInitialized: false,
      hasAdminAccount: false,
      usernames: ['MRINAL', 'SALMAN', 'SAJIB'],
      maintenanceMode: false,
      maintenanceMessage: '',
    };
  }

  var usersSheet = ss.getSheetByName(SHEET_NAMES.USERS);
  var hasAdmin = false;
  var usernames = [];
  if (usersSheet && usersSheet.getLastRow() > 1) {
    var rows = usersSheet.getRange(2, 1, usersSheet.getLastRow() - 1, 6).getValues();
    rows.forEach(function (r) {
      var uname = String(r[2] || '').trim().toUpperCase();
      if (uname) usernames.push(uname);
      if (uname === 'MRINAL' && String(r[5] || '').indexOf('sha256k$') === 0) {
        hasAdmin = true;
      }
    });
  }
  var settings = getSettings_();

  return {
    ok: true,
    databaseInitialized: true,
    spreadsheetTitle: ss.getName(),
    hasAdminAccount: hasAdmin,
    usernames: usernames.length > 0 ? usernames : ['MRINAL', 'SALMAN', 'SAJIB'],
    maintenanceMode: Boolean(settings.maintenanceMode),
    maintenanceMessage: settings.maintenanceMessage || '',
  };
}
