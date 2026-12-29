"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var lib_exports = {};
__export(lib_exports, {
  LogLevel: () => LogLevel,
  default: () => iCloudService,
  iCloudServiceStatus: () => iCloudServiceStatus
});
module.exports = __toCommonJS(lib_exports);
var import_node_events = __toESM(require("node:events"));
var import_node_fs = __toESM(require("node:fs"));
var import_fetch_cookie = __toESM(require("fetch-cookie"));
var import_node_os = __toESM(require("node:os"));
var import_node_path = __toESM(require("node:path"));
var import_node_crypto = __toESM(require("node:crypto"));
var import_tough_cookie = require("tough-cookie");
var import_authStore = require("./auth/authStore");
var import_iCSRPAuthenticator = require("./auth/iCSRPAuthenticator");
var import_serviceErrors = require("./auth/serviceErrors");
var import_fido2 = require("./auth/fido2");
var import_consts = require("./consts");
var import_account = require("./services/account");
var import_calendar = require("./services/calendar");
var import_drive = require("./services/drive");
var import_findMy = require("./services/findMy");
var import_photos = require("./services/photos");
var import_reminders = require("./services/reminders");
var import_contacts = require("./services/contacts");
var import_notes = require("./services/notes");
var import_ubiquity = require("./services/ubiquity");
const LOGIN_HOSTS = new Set([import_consts.AUTH_ENDPOINT, import_consts.SETUP_ENDPOINT].map((url) => new URL(url).hostname));
const ERROR_ACCOUNT_LOCKED = "-20209";
function isAccountLockedBody(body) {
  try {
    const data = JSON.parse(body);
    if (Array.isArray(data == null ? void 0 : data.serviceErrors)) {
      return data.serviceErrors.some(
        (e) => !!e && typeof e === "object" && String(e.code) === ERROR_ACCOUNT_LOCKED
      );
    }
  } catch {
  }
  return new RegExp(`"code"\\s*:\\s*"?${ERROR_ACCOUNT_LOCKED}"?`).test(body);
}
function accountLockedError(body) {
  return new Error(
    `ACCOUNT_LOCKED: Apple has locked this Apple Account for security reasons (Apple error ${ERROR_ACCOUNT_LOCKED}): ${body.slice(0, 300)}`
  );
}
class AccountLoginRejectedError extends Error {
}
function serverError(status, step) {
  return new Error(`RATE_LIMITED: Apple has temporarily blocked the login (HTTP ${status} on ${step})`);
}
function asLoginError(error) {
  var _a, _b;
  if (error instanceof TypeError && error.message === "fetch failed") {
    const cause = error.cause;
    return new Error(
      `CONNECTION_FAILED: Apple cannot be reached (${(_b = (_a = cause == null ? void 0 : cause.code) != null ? _a : cause == null ? void 0 : cause.message) != null ? _b : "no answer"})`
    );
  }
  return error;
}
const LogLevel = {
  Debug: 0,
  Info: 1,
  Warning: 2,
  Error: 3,
  Silent: Infinity
};
var iCloudServiceStatus = /* @__PURE__ */ ((iCloudServiceStatus2) => {
  iCloudServiceStatus2["NotStarted"] = "NotStarted";
  iCloudServiceStatus2["Started"] = "Started";
  iCloudServiceStatus2["MfaRequested"] = "MfaRequested";
  iCloudServiceStatus2["Authenticated"] = "Authenticated";
  iCloudServiceStatus2["Trusted"] = "Trusted";
  iCloudServiceStatus2["Ready"] = "Ready";
  iCloudServiceStatus2["Error"] = "Error";
  return iCloudServiceStatus2;
})(iCloudServiceStatus || {});
class iCloudService extends import_node_events.default {
  /**
   * The authentication store for this service instance.
   * Manages cookies & trust tokens.
   */
  authStore;
  /**
   * Shared CookieJar — mirrors pyicloud's requests.Session() cookiejar.
   * fetch-cookie stores every Set-Cookie response header here (including from
   * 503 / error responses) and sends matching cookies automatically.
   */
  cookieJar;
  /**
   * Cookie-jar-backed fetch — native globalThis.fetch wrapped with fetch-cookie
   * for automatic cookie handling across all domains.
   */
  fetch;
  /**
   * The options for this service instance.
   */
  options;
  /**
   * Cancellable delay backed by the ioBroker adapter timer (adapter.delay).
   * Pending timers are cleared automatically when the adapter unloads.
   */
  delay;
  /**
   * The status of the iCloudService.
   */
  status = "NotStarted" /* NotStarted */;
  /*
   *  Has PCS (private/protected cloud service?) enabled.
   *  The check is implemented by checking if the `isDeviceConsentedForPCS` key is present in the `requestWebAccessState` object.
   */
  pcsEnabled;
  /**
   * PCS access is granted.
   */
  pcsAccess;
  /**
   * Has ICRS (iCloud Recovery Service) disabled.
   * This should only be true when iCloud Advanced Data Protection is enabled.
   */
  ICDRSDisabled;
  accountInfo;
  /**
   * Parsed trusted phone number from GET /appleauth/auth.
   * Populated during the MFA challenge phase and used by requestSmsMfaCode / provideMfaCode.
   * Mirrors pyiCloud's TrustedPhoneNumber dataclass.
   */
  _trustedPhone;
  /**
   * Apple's raw trusted-phone object exactly as sent in GET /appleauth/auth.
   * Kept verbatim so a failed SMS request can be retried with the complete payload Apple
   * echoes back (numberWithDialCode, obfuscatedNumber, lastTwoDigits, pushMode, …) instead of
   * the minimal `{ id, nonFTEU }` form.
   */
  _trustedPhoneRaw;
  /**
   * Every trusted phone number Apple listed in GET /appleauth/auth, raw and in Apple's order.
   *
   * Accounts may have more than one number registered, and Apple's `trustedPhoneNumber` field
   * only names its own default — an SMS to it is acknowledged with HTTP 200 even when the
   * number is no longer reachable. Keeping the full list lets the user pick the number the code
   * should be sent to (requestSmsMfaCode(id) / the admin UI's selector).
   */
  _trustedPhones = [];
  /**
   * Set by invalidateSession(): the adapter logs in with a new instance from then on, whose saved
   * session a late answer to this one must not overwrite.
   */
  _sessionDropped = false;
  /** Set after requestSmsMfaCode() — routes provideMfaCode to /verify/phone/securitycode */
  _smsPhoneNumberId;
  /**
   * The channel Apple actually used for the last accepted PUT /appleauth/auth/verify/phone,
   * together with the exact `phoneNumber` payload that request carried.
   *
   * Apple echoes the delivery channel back as `mode` ("sms" or "voice"), and
   * POST verify/phone/securitycode is only accepted when it repeats that very mode — a code that
   * arrived by SMS but is verified with `mode: "voice"` is answered with -21669 ("incorrect
   * verification code"), indistinguishable from a genuinely wrong code. The `pushMode` of the
   * trusted phone from GET /appleauth/auth is NOT that channel: Apple reports German mobile
   * numbers as `pushMode: "voice"` while still delivering the requested code by SMS.
   */
  _smsVerification;
  /**
   * Parsed FIDO2 security-key challenge from GET /appleauth/auth (Apple's `fsaChallenge`).
   * Present only for accounts that have hardware security keys enrolled — for those accounts
   * SMS / trusted-device 2FA is disabled by Apple and this is the ONLY way to satisfy MFA.
   * Consumed by authenticateWithSecurityKey(). See src/lib/auth/fido2.ts.
   */
  _securityKeyChallenge;
  /**
   * A promise that can be awaited that resolves when the iCloudService is ready.
   * Will reject if an error occurs during authentication.
   */
  awaitReady = new Promise((resolve, reject) => {
    this.on("Ready" /* Ready */, resolve);
    this.on("Error" /* Error */, reject);
  });
  constructor(options) {
    super();
    this.options = options;
    this.delay = options.delay;
    if (!this.options.dataDirectory) {
      this.options.dataDirectory = import_node_path.default.join(import_node_os.default.homedir(), ".icloud");
    }
    this.cookieJar = new import_tough_cookie.CookieJar();
    this.authStore = new import_authStore.iCloudAuthenticationStore(this);
    const cookieFetch = (0, import_fetch_cookie.default)(globalThis.fetch, this.cookieJar);
    this.fetch = async (input, init) => {
      const response = await cookieFetch(input, init);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (this.options.username && !this._sessionDropped) {
        if (LOGIN_HOSTS.has(new URL(url).hostname)) {
          this.authStore.extractSessionHeaders(response);
          this.authStore.saveCookieJar(this.options.username);
          this.authStore.saveSession(this.options.username);
        } else if (response.headers.has("set-cookie")) {
          this.authStore.saveCookieJar(this.options.username);
        }
      }
      return response;
    };
  }
  _log(level, ...args) {
    if (typeof this.options.logger === "function") {
      this.options.logger(level, ...args);
    } else {
      if (LogLevel[this.options.logger || "Debug"] > level) {
        return;
      }
      args.unshift("[icloud]");
      if (level === LogLevel.Debug) {
        console.debug(...args);
      } else if (level === LogLevel.Info) {
        console.info(...args);
      } else if (level === LogLevel.Warning) {
        console.warn(...args);
      } else if (level === LogLevel.Error) {
        console.error(...args);
      }
    }
  }
  _setState(state, ...args) {
    this._log(LogLevel.Debug, "State changed to:", state);
    this.status = state;
    this.emit(state, ...args);
  }
  /**
   * Authenticates to the iCloud service.
   * If a username is not passed to this function, it will use the one provided to the options object in the constructor.
   * The same applies to the password.
   *
   * @param username The username to use instead of the one provided in this iCloudService's options
   * @param password The password to use instead of the one provided in this iCloudService's options
   */
  async authenticate(username, password) {
    username = username || this.options.username;
    password = password || this.options.password;
    if (!username) {
      throw new Error("Username was not provided");
    }
    if (typeof username !== "string") {
      throw new TypeError(
        `authenticate(username?: string, password?: string): 'username' was ${(username || JSON.stringify(username)).toString()}`
      );
    }
    this.options.username = username;
    if (!password) {
      throw new Error("Password was not provided");
    }
    if (typeof password !== "string") {
      throw new TypeError(
        `authenticate(username?: string, password?: string): 'password' was ${(password || JSON.stringify(password)).toString()}`
      );
    }
    Object.defineProperty(this.options, "password", {
      enumerable: false,
      // hide it from for..in
      value: password
    });
    if (!username) {
      throw new Error("Username is required");
    }
    if (!password) {
      throw new Error("Password is required");
    }
    if (!import_node_fs.default.existsSync(this.options.dataDirectory)) {
      import_node_fs.default.mkdirSync(this.options.dataDirectory);
    }
    this.authStore.loadSession(this.options.username);
    this.authStore.loadCookieJar(this.options.username);
    if (!this.authStore.trustToken) {
      this.authStore.loadTrustToken(this.options.username);
    }
    const clientId = this.authStore.clientId || `auth-${import_node_crypto.default.randomUUID().toLowerCase()}`;
    if (!this.authStore.clientId) {
      this.authStore.clientId = clientId;
      this.authStore.saveSession(this.options.username);
    }
    this._setState("Started" /* Started */);
    try {
      if (await this._reuseSession() || await this._renewSession()) {
        this._setState("Trusted" /* Trusted */);
        await this._finishLogin();
        return;
      }
      const appleId = username.trim().toLowerCase();
      let authEndpoint = "signin";
      let authData = {
        accountName: appleId,
        trustTokens: this.authStore.trustToken ? [this.authStore.trustToken] : [],
        rememberMe: true
        // always true — matches pyicloud behaviour
      };
      if (this.options.authMethod === "srp") {
        await this._openSigninPage();
        let conflictRetried = false;
        let refusalRetried = false;
        for (; ; ) {
          const authenticator = new import_iCSRPAuthenticator.GSASRPAuthenticator(appleId);
          const initData = await authenticator.getInit();
          this._log(LogLevel.Debug, "[auth] SRP init \u2192 POST", `${import_consts.AUTH_ENDPOINT}signin/init`);
          const initRaw = await this.fetch(`${import_consts.AUTH_ENDPOINT}signin/init`, {
            headers: this.authStore.getMfaHeaders(),
            method: "POST",
            body: JSON.stringify(initData)
          });
          this._log(LogLevel.Debug, "[auth] SRP init response status:", initRaw.status);
          if (initRaw.ok) {
            this.authStore.extractSessionHeaders(initRaw);
            const initResponse = await initRaw.json();
            authData = {
              ...authData,
              ...await authenticator.getComplete(password, initResponse)
            };
            break;
          }
          const initBody = await initRaw.text();
          if (isAccountLockedBody(initBody)) {
            throw accountLockedError(initBody);
          }
          if ((0, import_serviceErrors.isSigninInitRefused)(initRaw.status, initBody)) {
            if (!refusalRetried && !initRaw.headers.has("retry-after")) {
              refusalRetried = true;
              this._log(
                LogLevel.Debug,
                `[auth] SRP init refused by Apple (${import_serviceErrors.ERROR_SIGNIN_REFUSED}) \u2014 repeating it once with the session headers of the refusal`
              );
              this.authStore.extractSessionHeaders(initRaw);
              continue;
            }
            this.authStore.clearStaleSession(this.options.username);
            throw new Error(
              `RATE_LIMITED: Apple refused to start the login (HTTP 400, Apple error ${import_serviceErrors.ERROR_SIGNIN_REFUSED})`
            );
          }
          if (initRaw.status >= 500) {
            this.authStore.extractSessionHeaders(initRaw);
            this.authStore.saveCookieJar(this.options.username);
            this.authStore.saveSession(this.options.username);
            this._log(LogLevel.Debug, "[auth] SRP init response body:", initBody.slice(0, 300));
            throw serverError(initRaw.status, "signin/init");
          }
          if (initRaw.status === 409 && !conflictRetried) {
            conflictRetried = true;
            const staleBody = initBody.slice(0, 200);
            this._log(
              LogLevel.Debug,
              `[auth] SRP init returned 409 (${staleBody}) \u2014 discarding stale session and retrying once`
            );
            this.authStore.clearStaleSession(this.options.username);
            await this._openSigninPage();
            continue;
          }
          const errBody = initBody.slice(0, 200);
          if (initRaw.status === 409) {
            this.authStore.clearStaleSession(this.options.username);
            throw new Error(
              `SRP init failed (409): Apple refused to start the login. Please verify your Apple ID and password and try again in a few minutes. ${errBody}`
            );
          }
          throw new Error(`SRP init failed (${initRaw.status}): ${errBody}`);
        }
        authEndpoint = "signin/complete";
      } else {
        authData.password = this.options.password;
      }
      const signinUrl = `${import_consts.AUTH_ENDPOINT + authEndpoint}?isRememberMeEnabled=true`;
      this._log(LogLevel.Debug, "[auth] signin \u2192 POST", signinUrl);
      const authResponse = await this.fetch(signinUrl, {
        headers: this.authStore.getMfaHeaders(),
        method: "POST",
        body: JSON.stringify(authData)
      });
      this._log(LogLevel.Debug, "[auth] signin response status:", authResponse.status);
      this._log(
        LogLevel.Debug,
        "[auth] signin response headers:",
        JSON.stringify(Object.fromEntries(authResponse.headers.entries()))
      );
      this.authStore.extractSessionHeaders(authResponse);
      if (authResponse.status == 200) {
        this.authStore.saveCookieJar(this.options.username);
        if (this.authStore.processAuthSecrets(authResponse, this.options.username)) {
          if (this._requiresMfa(await this._accountLogin())) {
            await this._startMfa();
          } else {
            this._setState("Trusted" /* Trusted */);
            await this._finishLogin();
          }
        } else {
          throw new Error("Unable to process auth response!");
        }
      } else if (authResponse.status == 409) {
        if (this.authStore.processAuthSecrets(authResponse, this.options.username)) {
          const body = await authResponse.text();
          this._log(LogLevel.Debug, "[auth] 409 body:", body);
          if (await this._renewSession()) {
            this._log(LogLevel.Debug, "[auth] accountLogin after 409 succeeded \u2014 skipping MFA");
            await this._finishLogin();
          } else {
            await this._startMfa();
          }
        } else {
          throw new Error("Unable to process auth response (409) \u2014 missing session headers!");
        }
      } else {
        const fullBody = await authResponse.text();
        if (isAccountLockedBody(fullBody)) {
          this._log(LogLevel.Debug, "[auth] signin response body:", fullBody.slice(0, 300));
          throw accountLockedError(fullBody);
        }
        const body = fullBody.slice(0, 300);
        const knownErrorStatus = authResponse.status === 401 || authResponse.status === 403 || authResponse.status >= 500;
        this._log(knownErrorStatus ? LogLevel.Debug : LogLevel.Error, "[auth] signin response body:", body);
        if (authResponse.status == 401 || authResponse.status == 403) {
          this.authStore.clearStaleSession(this.options.username);
          throw new Error(
            `STALE_SESSION_401: Wrong Apple ID, wrong password or a stale session (HTTP ${authResponse.status}): ${body}`
          );
        }
        if (authResponse.status >= 500) {
          this.authStore.saveCookieJar(this.options.username);
          this.authStore.saveSession(this.options.username);
          throw serverError(authResponse.status, "signin/complete");
        }
        throw new Error(`Unexpected login error (HTTP ${authResponse.status}): ${body}`);
      }
    } catch (e) {
      const error = asLoginError(e);
      this._setState("Error" /* Error */, error);
      throw error;
    }
  }
  /**
   * Ask Apple whether the saved cookies are still good (pyicloud: _validate_token) and take the
   * account data from the answer. accountLogin must not follow: /validate only looks at the cookies,
   * the session token accountLogin needs expires much earlier and is then answered with HTTP 421.
   *
   * @returns true when the saved session is valid and trusted.
   */
  async _reuseSession() {
    const url = "https://setup.icloud.com/setup/ws/1/validate";
    const cookies = this.authStore.cookieNamesFor(url);
    if (!this.authStore.sessionToken || !cookies.includes("X-APPLE-WEBAUTH-TOKEN")) {
      return false;
    }
    this._log(LogLevel.Debug, "[auth] Validating existing session token...");
    const response = await this.fetch(url, {
      headers: this.authStore.getHeaders(),
      method: "POST",
      body: "null"
    });
    if (response.status !== 200) {
      const body = await response.text();
      if (isAccountLockedBody(body)) {
        throw accountLockedError(body);
      }
      if (response.status >= 500) {
        throw serverError(response.status, "validate");
      }
      this._log(
        LogLevel.Debug,
        `[auth] Session token invalid (HTTP ${response.status}) (cookies sent: ${cookies.join(", ")})`
      );
      return false;
    }
    const info = await response.json().catch(() => void 0);
    if (!(info == null ? void 0 : info.dsInfo) || !info.webservices || this._requiresMfa(info)) {
      this._log(LogLevel.Debug, "[auth] Session valid, but untrusted or without account data");
      return false;
    }
    this._log(LogLevel.Debug, "[auth] Session valid \u2014 skipping full signin");
    this.accountInfo = info;
    return true;
  }
  /**
   * Get a fresh session for the session and trust token (pyicloud: _authenticate_with_token), which
   * needs neither the password nor a second factor.
   *
   * @returns true when Apple accepted the tokens and trusts the session.
   */
  async _renewSession() {
    if (!this.authStore.sessionToken) {
      return false;
    }
    try {
      return !this._requiresMfa(await this._accountLogin());
    } catch (e) {
      if (e instanceof AccountLoginRejectedError) {
        this._log(LogLevel.Debug, `[auth] ${e.message} \u2014 session token not accepted`);
        return false;
      }
      throw e;
    }
  }
  /**
   * Load the sign-in page like the web client and pyicloud do before signin/init; it hands out the
   * session (scnt, session id, cookies) the sign-in then runs in. Not fatal when Apple refuses it.
   */
  async _openSigninPage() {
    var _a;
    const clientId = (_a = this.authStore.clientId) != null ? _a : "";
    const params = new URLSearchParams({
      frame_id: clientId,
      skVersion: "7",
      iframeid: clientId,
      client_id: import_consts.AUTH_HEADERS["X-Apple-Widget-Key"],
      response_type: import_consts.AUTH_HEADERS["X-Apple-OAuth-Response-Type"],
      redirect_uri: import_consts.AUTH_HEADERS["X-Apple-OAuth-Redirect-URI"],
      response_mode: import_consts.AUTH_HEADERS["X-Apple-OAuth-Response-Mode"],
      state: clientId,
      authVersion: "latest"
    });
    const response = await this.fetch(`${import_consts.AUTH_ENDPOINT}authorize/signin?${params.toString()}`, {
      headers: {
        "User-Agent": import_consts.AUTH_HEADERS["User-Agent"],
        Origin: import_consts.AUTH_HEADERS.Origin,
        Referer: import_consts.AUTH_HEADERS.Referer
      }
    });
    await response.text();
    this._log(LogLevel.Debug, "[auth] GET authorize/signin \u2192", response.status);
  }
  /** Fetch the second-factor options, ask for a push to the trusted devices and wait for the user. */
  async _startMfa() {
    try {
      await this._refreshAuthOptions();
      this._log(LogLevel.Debug, "[auth] PUT /appleauth/auth/verify/trusteddevice \u2014 requesting device push");
      const pushResp = await this.fetch(`${import_consts.AUTH_ENDPOINT}verify/trusteddevice`, {
        headers: this.authStore.getMfaHeaders(),
        method: "PUT"
      });
      const pushRespText = await pushResp.text();
      this._log(
        LogLevel.Debug,
        `[auth] PUT verify/trusteddevice \u2192 ${pushResp.status}: ${pushRespText.slice(0, 300)}`
      );
    } catch (e) {
      this._log(LogLevel.Debug, "[auth] auth challenge request failed (non-fatal):", String(e));
    }
    this._setState("MfaRequested" /* MfaRequested */);
  }
  /**
   * True when Apple still wants a second factor for the session an account response describes.
   * pyiCloud: requires_2fa = hsaVersion >= 2 && (hsaChallengeRequired || !hsaTrustedBrowser).
   * Even HTTP 200 does NOT mean the session is trusted — Apple returns 200 with
   * hsaTrustedBrowser=false when 2FA has never been completed.
   *
   * @param info - Body of an accountLogin or /validate response.
   */
  _requiresMfa(info) {
    var _a, _b;
    return ((_b = (_a = info == null ? void 0 : info.dsInfo) == null ? void 0 : _a.hsaVersion) != null ? _b : 0) >= 2 && ((info == null ? void 0 : info.hsaChallengeRequired) === true || (info == null ? void 0 : info.hsaTrustedBrowser) === false);
  }
  /** Last step of every login once accountInfo is set: PCS state, persist the session, Ready. */
  async _finishLogin() {
    try {
      await this.checkPCS();
    } catch (e) {
      this._log(LogLevel.Debug, "Could not get PCS state:", String(e));
    }
    if (this.options.username) {
      this.authStore.saveCookieJar(this.options.username);
      this.authStore.saveSession(this.options.username);
    }
    this._setState("Ready" /* Ready */);
  }
  /**
   * Complete the login after an accepted second factor. Runs in the background: failures are
   * reported through the Error state and must not surface as an unhandled rejection, which would
   * crash the adapter.
   */
  _completeMfaLogin() {
    const run = async () => {
      if (this.options.trustDevice) {
        await this._getTrustToken();
      }
      if (this._requiresMfa(await this._accountLogin())) {
        this._log(LogLevel.Warning, "Apple accepted the login, but does not trust this device");
      }
      await this._finishLogin();
    };
    run().catch((e) => this._setState("Error" /* Error */, asLoginError(e)));
  }
  /**
   * GET /appleauth/auth — (re-)fetch Apple's MFA options and refresh the session headers.
   *
   * Apple hands out a fresh scnt / session id / X-Apple-Auth-Attributes with every response, and
   * an MFA request that carries stale ones is answered with a 5xx or -21669. Call this right
   * before any verify/* request that does not directly follow the sign-in.
   */
  async _refreshAuthOptions() {
    this._log(LogLevel.Debug, "[auth] GET /appleauth/auth \u2014 fetching auth options");
    const authResp = await this.fetch(import_consts.AUTH_ENDPOINT.replace(/\/$/, ""), {
      headers: this.authStore.getMfaHeaders()
    });
    this.authStore.extractSessionHeaders(authResp);
    const authRespText = await authResp.text();
    this._log(LogLevel.Debug, `[auth] GET /appleauth/auth \u2192 ${authResp.status}: ${authRespText}`);
    this._parseAuthOptions(authRespText);
  }
  /**
   * Parse Apple's MFA options: trusted phone number(s) and the FIDO2 security-key challenge.
   * Mirrors pyiCloud's _get_mfa_auth_options. Never throws — a body that is not the expected
   * JSON simply leaves the previously parsed values in place.
   *
   * @param authRespText - Raw body of a GET /appleauth/auth response.
   */
  _parseAuthOptions(authRespText) {
    var _a, _b, _c;
    try {
      const authOptions = JSON.parse(authRespText);
      const phoneVerification = authOptions == null ? void 0 : authOptions.phoneNumberVerification;
      const phoneList = (_a = authOptions == null ? void 0 : authOptions.trustedPhoneNumbers) != null ? _a : phoneVerification == null ? void 0 : phoneVerification.trustedPhoneNumbers;
      if (Array.isArray(phoneList)) {
        const usable = phoneList.filter((p) => p && typeof p === "object" && p.id !== void 0);
        if (usable.length) {
          this._trustedPhones = usable;
        }
      }
      const phoneData = (_c = (_b = authOptions == null ? void 0 : authOptions.trustedPhoneNumber) != null ? _b : phoneVerification == null ? void 0 : phoneVerification.trustedPhoneNumber) != null ? _c : this._trustedPhones[0];
      if ((phoneData == null ? void 0 : phoneData.id) !== void 0) {
        if (!this._trustedPhones.length) {
          this._trustedPhones = [phoneData];
        }
        this._trustedPhoneRaw = phoneData;
        this._trustedPhone = {
          id: phoneData.id,
          nonFTEU: typeof phoneData.nonFTEU === "boolean" ? phoneData.nonFTEU : void 0,
          pushMode: typeof phoneData.pushMode === "string" ? phoneData.pushMode : void 0
        };
        this._log(
          LogLevel.Debug,
          `[auth] Trusted phone: id=${this._trustedPhone.id}, nonFTEU=${this._trustedPhone.nonFTEU}, pushMode=${this._trustedPhone.pushMode}`
        );
        if (this._trustedPhones.length > 1) {
          const listed = this.trustedPhoneNumbers.map((n) => {
            var _a2, _b2;
            return `id=${String(n.id)} (${(_b2 = (_a2 = n.obfuscatedNumber) != null ? _a2 : n.numberWithDialCode) != null ? _b2 : "?"})`;
          }).join(", ");
          this._log(
            LogLevel.Debug,
            `[auth] ${this._trustedPhones.length} trusted phone numbers available: ${listed} \u2014 default is id=${String(this._trustedPhone.id)}`
          );
        }
      }
      const fsa = authOptions == null ? void 0 : authOptions.fsaChallenge;
      const keyHandles = fsa == null ? void 0 : fsa.keyHandles;
      if (fsa && typeof fsa.challenge === "string" && typeof fsa.rpId === "string" && Array.isArray(keyHandles) && keyHandles.every((k) => typeof k === "string")) {
        this._securityKeyChallenge = {
          challenge: fsa.challenge,
          rpId: fsa.rpId,
          keyHandles
        };
        this._log(
          LogLevel.Debug,
          `[auth] Security-key challenge present: rpId=${fsa.rpId}, ${keyHandles.length} keyHandle(s)`
        );
      }
    } catch {
    }
  }
  /**
   * Request Apple to send a 2FA code via SMS to the trusted phone number.
   * Use this when no push notification arrives on trusted devices.
   * Mirrors pyiCloud's `_request_sms_2fa_code`: throws if no trusted phone number is available.
   *
   * @param phoneNumberId - Optional explicit phone number ID, as listed by {@link trustedPhoneNumbers}. When omitted, Apple's own default is used.
   * @returns The number the code was actually addressed to, so the caller can name it to the user.
   */
  async requestSmsMfaCode(phoneNumberId) {
    var _a, _b, _c, _d, _e;
    try {
      await this._refreshAuthOptions();
    } catch (e) {
      this._log(LogLevel.Debug, "[auth] refreshing auth options before SMS request failed:", String(e));
    }
    let id;
    if (phoneNumberId !== void 0) {
      id = phoneNumberId;
    } else if (this._trustedPhone !== void 0) {
      id = this._trustedPhone.id;
    } else {
      id = 1;
      this._log(
        LogLevel.Warning,
        "[auth] No trusted phone number in auth options \u2014 trying SMS fallback with phone id=1"
      );
    }
    const selectedRaw = (_b = this._trustedPhones.find((p) => String(p.id) === String(id))) != null ? _b : String((_a = this._trustedPhone) == null ? void 0 : _a.id) === String(id) ? this._trustedPhoneRaw : void 0;
    const selected = this.trustedPhoneNumbers.find((p) => String(p.id) === String(id));
    this._log(
      LogLevel.Debug,
      `[auth] Requesting SMS code for phone id=${String(id)}${(selected == null ? void 0 : selected.obfuscatedNumber) ? ` (${selected.obfuscatedNumber})` : ""}${phoneNumberId !== void 0 ? " \u2014 explicitly selected" : " \u2014 Apple's default"}`
    );
    const phonePayload = { id };
    const nonFTEU = (_d = selectedRaw == null ? void 0 : selectedRaw.nonFTEU) != null ? _d : (_c = this._trustedPhone) == null ? void 0 : _c.nonFTEU;
    if (typeof nonFTEU === "boolean") {
      phonePayload.nonFTEU = nonFTEU;
    }
    let sentPayload = phonePayload;
    let attempt = await this._putVerifyPhone(phonePayload);
    if (!attempt.ok && attempt.status >= 500 && selectedRaw) {
      const fullPayload = { ...selectedRaw, id };
      const addsFields = Object.keys(fullPayload).some((k) => !(k in phonePayload));
      if (addsFields) {
        this._log(
          LogLevel.Debug,
          `[auth] SMS request rejected with HTTP ${attempt.status} \u2014 retrying with full phone payload`
        );
        attempt = await this._putVerifyPhone(fullPayload);
        sentPayload = fullPayload;
      }
    }
    if (!attempt.ok) {
      throw new Error(this._describeSmsFailure(attempt.status, attempt.body));
    }
    this._smsPhoneNumberId = id;
    this._smsVerification = { mode: (_e = this._parseVerifyPhoneMode(attempt.body)) != null ? _e : "sms", phonePayload: sentPayload };
    return selected;
  }
  /**
   * Single PUT /appleauth/auth/verify/phone round trip.
   *
   * @param phonePayload - The `phoneNumber` object sent to Apple.
   */
  async _putVerifyPhone(phonePayload) {
    this._log(
      LogLevel.Debug,
      `[auth] PUT /appleauth/auth/verify/phone \u2014 payload ${JSON.stringify({ phoneNumber: phonePayload, mode: "sms" })}`
    );
    const resp = await this.fetch(`${import_consts.AUTH_ENDPOINT}verify/phone`, {
      headers: this.authStore.getMfaHeaders(),
      method: "PUT",
      body: JSON.stringify({ phoneNumber: phonePayload, mode: "sms" })
    });
    this.authStore.extractSessionHeaders(resp);
    const body = await resp.text();
    this._log(LogLevel.Debug, `[auth] SMS request \u2192 ${resp.status}: ${body.slice(0, 2e3)}`);
    return { ok: resp.ok, status: resp.status, body };
  }
  /**
   * Extract the delivery channel Apple confirmed for a PUT /appleauth/auth/verify/phone response.
   * Apple reports it as the top-level `mode`, and repeats it in the echoed phone number's
   * `pushMode`. Returns undefined when the body is not the expected JSON.
   *
   * @param body - Raw response body of the verify/phone request.
   */
  _parseVerifyPhoneMode(body) {
    var _a;
    try {
      const parsed = JSON.parse(body);
      if (typeof (parsed == null ? void 0 : parsed.mode) === "string" && parsed.mode) {
        return parsed.mode;
      }
      if (typeof ((_a = parsed == null ? void 0 : parsed.phoneNumber) == null ? void 0 : _a.pushMode) === "string" && parsed.phoneNumber.pushMode) {
        return parsed.phoneNumber.pushMode;
      }
    } catch {
    }
    return void 0;
  }
  /**
   * Turn a failed SMS request into a message the user can act on instead of Apple's raw JSON
   * (whose leading, obfuscated phone number pushed the actual error out of the log).
   *
   * @param status - HTTP status of the failed verify/phone request.
   * @param body - Raw response body of that request.
   */
  _describeSmsFailure(status, body) {
    var _a, _b;
    const errors = this._parseServiceErrors(body);
    const codes = errors.map((e) => String(e == null ? void 0 : e.code));
    const appleMessage = (_a = errors.find((e) => typeof (e == null ? void 0 : e.message) === "string")) == null ? void 0 : _a.message;
    let securityCode;
    try {
      const parsed = JSON.parse(body);
      securityCode = (_b = parsed == null ? void 0 : parsed.securityCode) != null ? _b : parsed;
    } catch {
    }
    if ((securityCode == null ? void 0 : securityCode.tooManyCodesSent) === true || codes.includes("-21878")) {
      return "Apple has sent too many verification codes to this number and is blocking further SMS. Please wait a few hours, or confirm the code on a trusted Apple device instead.";
    }
    if ((securityCode == null ? void 0 : securityCode.securityCodeLocked) === true || (securityCode == null ? void 0 : securityCode.tooManyCodesValidated) === true) {
      return "Apple has temporarily locked code verification for this account. Please sign in again later.";
    }
    if (this._securityKeyChallenge) {
      return `Apple rejected the SMS request (HTTP ${status})${appleMessage ? `: ${appleMessage}` : ""}. This account has a security key (FIDO2) enrolled \u2014 Apple does not send SMS codes for such accounts. Please use the security key, or enter the code shown on a trusted Apple device.`;
    }
    const detail = appleMessage != null ? appleMessage : errors.length ? JSON.stringify(errors) : this._stripEchoedPhone(body);
    return `SMS request failed (HTTP ${status})${detail ? `: ${detail}` : ""}`;
  }
  /**
   * Drop the echoed (obfuscated) phone number from an Apple auth response so the remaining,
   * informative part fits into a log line / error message.
   *
   * @param body - The raw response body.
   */
  _stripEchoedPhone(body) {
    try {
      const parsed = JSON.parse(body);
      delete parsed.phoneNumber;
      delete parsed.trustedPhoneNumber;
      delete parsed.trustedPhoneNumbers;
      return JSON.stringify(parsed).slice(0, 300);
    } catch {
      return body.slice(0, 300);
    }
  }
  /**
   * All phone numbers Apple will send a 2FA code to for the current login, in Apple's order.
   * Empty until the MFA challenge has been parsed. Intended for the admin UI, which offers them
   * for selection and passes the chosen id back to {@link requestSmsMfaCode} — Apple confirms an
   * SMS to its own default with HTTP 200 even when that number is no longer reachable, so the
   * user needs to be able to pick a different one.
   */
  get trustedPhoneNumbers() {
    var _a;
    const defaultId = (_a = this._trustedPhone) == null ? void 0 : _a.id;
    return this._trustedPhones.map((p) => ({
      id: p.id,
      obfuscatedNumber: typeof p.obfuscatedNumber === "string" ? p.obfuscatedNumber : void 0,
      numberWithDialCode: typeof p.numberWithDialCode === "string" ? p.numberWithDialCode : void 0,
      lastTwoDigits: typeof p.lastTwoDigits === "string" ? p.lastTwoDigits : void 0,
      pushMode: typeof p.pushMode === "string" ? p.pushMode : void 0,
      nonFTEU: typeof p.nonFTEU === "boolean" ? p.nonFTEU : void 0,
      isDefault: defaultId !== void 0 && String(p.id) === String(defaultId)
    }));
  }
  /**
   * True when Apple's MFA challenge for the current login requires a hardware security key
   * (the auth response carried an `fsaChallenge`). For such accounts SMS / trusted-device 2FA is
   * disabled by Apple, so {@link authenticateWithSecurityKey} is the only way forward.
   */
  get securityKeyRequested() {
    return this._securityKeyChallenge !== void 0;
  }
  /**
   * Probe whether this host can perform security-key login (Linux + libfido2 CLI tools present).
   * Cheap/synchronous — safe to call from the adapter to decide between offering the FIDO2 button
   * and showing a "not supported on this platform" hint.
   */
  get securityKeyCapability() {
    return (0, import_fido2.detectFido2Support)();
  }
  /**
   * Satisfy a security-key MFA challenge by producing a WebAuthn assertion with a physical key.
   *
   * Strategy (no device pinning — security keys often expose no unique USB serial): within a time
   * window, repeatedly enumerate the connected FIDO2 authenticators and offer each of Apple's
   * keyHandles to each device. A device that does NOT hold a given credential rejects instantly
   * and silently (no blink); only the matching key raises a user-presence prompt (blinks) and waits
   * for a touch. The first assertion that succeeds is POSTed to Apple's /verify/security/key
   * endpoint, after which the normal Authenticated → Trusted → Ready flow runs (mirroring
   * provideMfaCode). This works even with many identical keys plugged in at once.
   *
   * Mirrors pyicloud's `confirm_security_key()` for the Apple-facing request/encoding details.
   *
   * @param options                      Tuning parameters and the progress callback (all optional).
   * @param options.timeoutMs            Overall window to wait for a successful touch. Default 5 min.
   * @param options.pollIntervalMs       How often to re-scan for devices. Default 5 s.
   * @param options.perAttemptTimeoutMs  Per-assertion touch timeout before retrying. Default 25 s.
   * @param options.onProgress           Live status callback for the adapter UI.
   */
  async authenticateWithSecurityKey(options) {
    var _a, _b, _c, _d, _e;
    const challenge = this._securityKeyChallenge;
    if (!challenge) {
      throw new Error("No security-key challenge available \u2014 not in a security-key MFA state.");
    }
    const cap = (0, import_fido2.detectFido2Support)();
    if (!cap.supported) {
      throw new Error((_a = cap.reason) != null ? _a : "Security-key (FIDO2) login is not supported on this platform.");
    }
    if (!this.authStore.validateAuthSecrets()) {
      throw new Error("Cannot authenticate with a security key without calling authenticate first!");
    }
    const timeoutMs = (_b = options == null ? void 0 : options.timeoutMs) != null ? _b : 5 * 6e4;
    const pollIntervalMs = (_c = options == null ? void 0 : options.pollIntervalMs) != null ? _c : 5e3;
    const perAttemptTimeoutMs = (_d = options == null ? void 0 : options.perAttemptTimeoutMs) != null ? _d : 25e3;
    const onProgress = (_e = options == null ? void 0 : options.onProgress) != null ? _e : (() => {
    });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      let devices;
      try {
        devices = await (0, import_fido2.listFido2Devices)();
      } catch (e) {
        this._log(LogLevel.Warning, "[auth] Could not list FIDO2 devices:", String(e));
        devices = [];
      }
      if (devices.length === 0) {
        onProgress("waiting-for-key");
        await this.delay(Math.max(0, Math.min(pollIntervalMs, deadline - Date.now())));
        continue;
      }
      onProgress("key-detected", devices.join(", "));
      const current = await this._refreshSecurityKeyChallenge();
      if (!current) {
        this._log(LogLevel.Warning, "[auth] No fresh security-key challenge from Apple \u2014 retrying");
        onProgress("no-match");
        await this.delay(Math.max(0, Math.min(pollIntervalMs, deadline - Date.now())));
        continue;
      }
      const challengeRaw = (0, import_fido2.b64decode)(current.challenge);
      const clientDataJSON = (0, import_fido2.buildClientDataJSON)(challengeRaw, "https://apple.com");
      const credentialIds = current.keyHandles.map((h) => (0, import_fido2.b64decode)(h));
      for (const device of devices) {
        for (const credentialId of credentialIds) {
          if (Date.now() >= deadline) {
            break;
          }
          onProgress("signing", device);
          let assertion;
          try {
            assertion = await (0, import_fido2.getAssertion)({
              device,
              rpId: current.rpId,
              credentialId,
              clientDataJSON,
              userVerification: false,
              timeoutMs: Math.min(perAttemptTimeoutMs, Math.max(1e3, deadline - Date.now())),
              log: (msg) => this._log(LogLevel.Debug, `[auth][fido2] ${msg}`)
            });
          } catch (e) {
            this._log(LogLevel.Debug, `[auth][fido2] attempt on ${device} failed: ${String(e)}`);
            continue;
          }
          if (assertion) {
            onProgress("verifying");
            await this._submitSecurityKeyAssertion(current, assertion);
            onProgress("success");
            return;
          }
        }
      }
      onProgress("no-match");
      await this.delay(Math.max(0, Math.min(pollIntervalMs, deadline - Date.now())));
    }
    onProgress("timeout");
    throw new Error("Security-key authentication timed out \u2014 no matching key was touched in time.");
  }
  /**
   * Re-fetch Apple's `fsaChallenge` via GET /appleauth/auth and update {@link _securityKeyChallenge}.
   *
   * Apple's security-key challenge is single-use and short-lived: the one captured during the
   * initial login (or one already consumed by a previous touch) is rejected server-side with
   * serviceError -27962 ("Failed to verify security key"). This must therefore be called fresh
   * immediately before each signing round — mirrors icloud3's `_get_webauthn_options()`.
   *
   * @returns The refreshed challenge, or `undefined` if Apple no longer presents an `fsaChallenge`.
   */
  async _refreshSecurityKeyChallenge() {
    try {
      const resp = await this.fetch(import_consts.AUTH_ENDPOINT.replace(/\/$/, ""), {
        headers: this.authStore.getMfaHeaders()
      });
      this.authStore.extractSessionHeaders(resp);
      const text = await resp.text();
      if (!text.trim()) {
        this._log(
          LogLevel.Warning,
          `[auth] GET /appleauth/auth returned an empty body (HTTP ${resp.status}) on security-key challenge refresh`
        );
        return void 0;
      }
      const authOptions = JSON.parse(text);
      const fsa = authOptions == null ? void 0 : authOptions.fsaChallenge;
      const keyHandles = fsa == null ? void 0 : fsa.keyHandles;
      if (fsa && typeof fsa.challenge === "string" && typeof fsa.rpId === "string" && Array.isArray(keyHandles) && keyHandles.every((k) => typeof k === "string")) {
        this._securityKeyChallenge = {
          challenge: fsa.challenge,
          rpId: fsa.rpId,
          keyHandles
        };
        this._log(
          LogLevel.Debug,
          `[auth] Refreshed security-key challenge (rpId=${fsa.rpId}, ${keyHandles.length} keyHandle(s))`
        );
        return this._securityKeyChallenge;
      }
      this._log(LogLevel.Warning, "[auth] GET /appleauth/auth returned no fsaChallenge on refresh");
    } catch (e) {
      this._log(LogLevel.Warning, "[auth] Failed to refresh security-key challenge:", String(e));
    }
    return void 0;
  }
  /**
   * POST a completed WebAuthn assertion to Apple and advance the auth state machine.
   * Mirrors the tail of provideMfaCode(): Authenticated → (trust) → Ready.
   *
   * @param challenge The security-key challenge whose `challenge`/`rpId` are echoed back to Apple.
   * @param assertion The WebAuthn assertion produced by the physical key.
   */
  async _submitSecurityKeyAssertion(challenge, assertion) {
    const body = {
      challenge: challenge.challenge,
      clientData: (0, import_fido2.b64encode)(assertion.clientDataJSON),
      signatureData: (0, import_fido2.b64encode)(assertion.signature),
      authenticatorData: (0, import_fido2.b64encode)(assertion.authenticatorData),
      userHandle: assertion.userHandle ? (0, import_fido2.b64encode)(assertion.userHandle) : null,
      credentialID: (0, import_fido2.b64encode)(assertion.credentialId),
      rpId: challenge.rpId
    };
    this._log(LogLevel.Debug, "[auth] POST /verify/security/key \u2014 submitting assertion");
    const resp = await this.fetch(`${import_consts.AUTH_ENDPOINT}verify/security/key`, {
      headers: this.authStore.getMfaHeaders(),
      method: "POST",
      body: JSON.stringify(body)
    });
    const text = await resp.text();
    this._log(LogLevel.Debug, `[auth] verify/security/key \u2192 ${resp.status}: ${text.slice(0, 300)}`);
    const outcome = (0, import_serviceErrors.classifySecurityKeyVerification)(resp.status, text);
    if (outcome === "conflict") {
      this._log(
        LogLevel.Debug,
        "[auth] Security-key verification answered 409 without a service error \u2014 continuing with the trust flow"
      );
    } else if (outcome === "rejected") {
      throw new Error(`Security-key verification failed (HTTP ${resp.status}): ${text.slice(0, 300)}`);
    }
    this._securityKeyChallenge = void 0;
    this._smsPhoneNumberId = void 0;
    this._smsVerification = void 0;
    this._trustedPhones = [];
    this._setState("Authenticated" /* Authenticated */);
    this._completeMfaLogin();
  }
  /**
   * Call this to provide the MFA code that was sent to the user's devices.
   *
   * @param code The six digit MFA code.
   */
  async provideMfaCode(code) {
    if (typeof code !== "string") {
      throw new TypeError(`provideMfaCode(code: string): 'code' was ${code.toString()}`);
    }
    code = code.replace(/\D/g, "");
    if (code.length !== 6) {
      this._log(LogLevel.Warning, "Provided MFA wasn't 6-digits!");
    }
    if (!this.authStore.validateAuthSecrets()) {
      throw new Error("Cannot provide MFA code without calling authenticate first!");
    }
    const primary = this._smsPhoneNumberId !== void 0 ? "sms" : "device";
    const fallback = primary === "sms" ? "device" : "sms";
    const channels = [primary, fallback];
    let last;
    let accepted = false;
    for (const channel of channels) {
      last = await this._submitSecurityCode(channel, code);
      if (last.repair) {
        accepted = true;
        break;
      }
      if (last.status === 204 || last.status === 200) {
        accepted = true;
        break;
      }
      if (last.status === 409 && !this._isCodeRejection(last.body)) {
        this._log(
          LogLevel.Warning,
          "[auth] Code verification answered 409 without a rejection error \u2014 continuing with the trust flow"
        );
        accepted = true;
        break;
      }
      if (this._isCodeLockout(last.body)) {
        this._log(LogLevel.Error, "[auth] Apple reports too many failed attempts (-21670) \u2014 giving up");
        break;
      }
      this._log(
        LogLevel.Debug,
        `[auth] ${channel} endpoint did not accept the code (HTTP ${last.status}) \u2014 trying the other channel`
      );
    }
    if (!accepted) {
      throw new Error(this._describeCodeFailure(last));
    }
    this._smsPhoneNumberId = void 0;
    this._smsVerification = void 0;
    this._trustedPhones = [];
    this._setState("Authenticated" /* Authenticated */);
    this._completeMfaLogin();
  }
  /**
   * POST the six-digit code to one of Apple's two verification endpoints.
   *
   * @param channel - `sms` → /verify/phone/securitycode, `device` → /verify/trusteddevice/securitycode.
   * @param code - The six digit MFA code.
   */
  async _submitSecurityCode(channel, code) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    let response;
    if (channel === "sms") {
      const id = (_c = (_b = this._smsPhoneNumberId) != null ? _b : (_a = this._trustedPhone) == null ? void 0 : _a.id) != null ? _c : 1;
      let phonePayload;
      if (this._smsVerification) {
        phonePayload = { ...this._smsVerification.phonePayload, id };
      } else {
        phonePayload = { id };
        if (((_d = this._trustedPhone) == null ? void 0 : _d.nonFTEU) !== void 0) {
          phonePayload.nonFTEU = this._trustedPhone.nonFTEU;
        }
      }
      const mode = (_h = (_g = (_e = this._smsVerification) == null ? void 0 : _e.mode) != null ? _g : (_f = this._trustedPhone) == null ? void 0 : _f.pushMode) != null ? _h : "sms";
      this._log(LogLevel.Debug, `[auth] POST /verify/phone/securitycode (phone id ${id}, mode ${mode})`);
      response = await this.fetch(`${import_consts.AUTH_ENDPOINT}verify/phone/securitycode`, {
        headers: this.authStore.getMfaHeaders(),
        method: "POST",
        body: JSON.stringify({ phoneNumber: phonePayload, securityCode: { code }, mode })
      });
    } else {
      this._log(LogLevel.Debug, "[auth] POST /verify/trusteddevice/securitycode (device push)");
      response = await this.fetch(`${import_consts.AUTH_ENDPOINT}verify/trusteddevice/securitycode`, {
        headers: this.authStore.getMfaHeaders(),
        method: "POST",
        body: JSON.stringify({ securityCode: { code } })
      });
    }
    this.authStore.extractSessionHeaders(response);
    const body = await response.text();
    this._log(LogLevel.Debug, `[auth] verify ${channel} securitycode \u2192 ${response.status}: ${body.slice(0, 2e3)}`);
    const repair = channel === "sms" && response.status === 412 && response.headers.has("x-apple-repair-session-token");
    return { status: response.status, body, repair };
  }
  /**
   * Parse Apple's `serviceErrors` / `service_errors` array out of a raw response body.
   * Returns an empty array when the body is not JSON or carries no errors.
   *
   * @param body - The raw response body of an auth request.
   */
  _parseServiceErrors(body) {
    return (0, import_serviceErrors.parseServiceErrors)(body);
  }
  /**
   * True when Apple's error body states that the code itself was refused (wrong, expired or
   * locked) rather than signalling a session / channel mismatch.
   * pyiCloud maps -21669 to "wrong verification code"; -21670 is the too-many-attempts lockout.
   *
   * NOTE: -21669 is endpoint-local — it only means "this endpoint does not know this code".
   * A code that belongs to the *other* channel produces the very same error, so this must not
   * be treated as a final verdict on the code itself (see provideMfaCode).
   *
   * @param body - The raw response body of a securitycode request.
   */
  _isCodeRejection(body) {
    return this._parseServiceErrors(body).some((e) => ["-21669", "-21670"].includes(String(e == null ? void 0 : e.code)));
  }
  /**
   * True when Apple locked further code attempts after too many failures (-21670).
   *
   * @param body - The raw response body of a securitycode request.
   */
  _isCodeLockout(body) {
    return this._parseServiceErrors(body).some((e) => String(e == null ? void 0 : e.code) === "-21670");
  }
  /**
   * Turn the last failed securitycode response into a message a user can act on, instead of
   * dumping Apple's raw JSON (which made the internal error code -21669 look like a mangled
   * version of the entered code).
   *
   * @param last - Status and body of the last verification attempt, if any.
   * @param last.status - HTTP status of that attempt.
   * @param last.body - Raw response body of that attempt.
   */
  _describeCodeFailure(last) {
    var _a, _b, _c;
    const errors = this._parseServiceErrors((_a = last == null ? void 0 : last.body) != null ? _a : "");
    const codes = errors.map((e) => String(e == null ? void 0 : e.code));
    if (codes.includes("-21670")) {
      return "Too many failed attempts \u2014 Apple has temporarily locked code entry (Apple error -21670). Please sign in again later and request a new code.";
    }
    if (codes.includes("-21669")) {
      return "Apple rejected the verification code (Apple error -21669: wrong or expired code). Please request a new code and enter it right after it arrives.";
    }
    const appleMessage = (_b = errors.find((e) => typeof (e == null ? void 0 : e.message) === "string")) == null ? void 0 : _b.message;
    const detail = appleMessage != null ? appleMessage : (last == null ? void 0 : last.body) ? last.body.slice(0, 200) : "";
    return `Code verification failed (HTTP ${(_c = last == null ? void 0 : last.status) != null ? _c : "unknown"})${detail ? `: ${detail}` : ""}`;
  }
  async _getTrustToken() {
    if (!this.authStore.validateAuthSecrets()) {
      throw new Error("Cannot get auth token without calling authenticate first!");
    }
    this._log(LogLevel.Warning, "Trusting device");
    const authResponse = await this.fetch(`${import_consts.AUTH_ENDPOINT}2sv/trust`, { headers: this.authStore.getMfaHeaders() });
    if (this.authStore.processAccountTokens(this.options.username, authResponse)) {
      this._setState("Trusted" /* Trusted */);
    } else {
      this._log(LogLevel.Error, "Unable to trust device!");
    }
  }
  /**
   * POST accountLogin: trade the session and trust token for the iCloud cookies and account data.
   *
   * @returns Apple's account data, also stored in accountInfo.
   */
  async _accountLogin() {
    var _a, _b;
    this._log(LogLevel.Debug, "[setup] accountLogin \u2192 POST", import_consts.SETUP_ENDPOINT);
    const response = await this.fetch(import_consts.SETUP_ENDPOINT, {
      headers: import_consts.DEFAULT_HEADERS,
      method: "POST",
      body: JSON.stringify({
        accountCountryCode: this.authStore.accountCountry,
        dsWebAuthToken: this.authStore.sessionToken,
        extended_login: true,
        trustToken: (_a = this.authStore.trustToken) != null ? _a : ""
      })
    });
    this._log(LogLevel.Debug, "[setup] accountLogin response status:", response.status);
    if (response.status !== 200) {
      const body = await response.text().catch(() => "");
      if (isAccountLockedBody(body)) {
        throw accountLockedError(body);
      }
      if (response.status >= 500) {
        throw serverError(response.status, "accountLogin");
      }
      throw new AccountLoginRejectedError(`accountLogin failed (HTTP ${response.status})`);
    }
    const info = await response.json();
    this.accountInfo = info;
    this._log(
      LogLevel.Debug,
      `[setup] accountLogin: hsaTrustedBrowser=${info == null ? void 0 : info.hsaTrustedBrowser}, hsaChallengeRequired=${info == null ? void 0 : info.hsaChallengeRequired}, hsaVersion=${(_b = info == null ? void 0 : info.dsInfo) == null ? void 0 : _b.hsaVersion}, termsUpdateNeeded=${info == null ? void 0 : info.termsUpdateNeeded}`
    );
    return info;
  }
  /**
   * Returns URL query parameters matching pyiCloud's self.params.
   * These are required for setup.icloud.com PCS-related endpoints.
   */
  getParams() {
    return this._getSetupParams();
  }
  _getSetupParams() {
    var _a, _b;
    const params = new URLSearchParams({
      clientBuildNumber: "2534Project66",
      clientMasteringNumber: "2534B22",
      clientId: this.authStore.clientId || ""
    });
    const dsid = (_b = (_a = this.accountInfo) == null ? void 0 : _a.dsInfo) == null ? void 0 : _b.dsid;
    if (dsid != null) {
      params.set("dsid", String(dsid));
    }
    return params;
  }
  /**
   * Updates the PCS state (iCloudService.pcsEnabled, iCloudService.pcsAccess, iCloudService.ICDRSDisabled).
   */
  async checkPCS() {
    const params = this._getSetupParams();
    const pcsTest = await this.fetch(
      `https://setup.icloud.com/setup/ws/1/requestWebAccessState?${params.toString()}`,
      {
        headers: this.authStore.getHeaders(),
        method: "POST"
      }
    );
    if (pcsTest.status == 200) {
      const j = await pcsTest.json();
      this.pcsEnabled = typeof j.isDeviceConsentedForPCS == "boolean";
      this.pcsAccess = this.pcsEnabled ? j.isDeviceConsentedForPCS : true;
      this.ICDRSDisabled = j.isICDRSDisabled || false;
    } else {
      throw new Error(`checkPCS: response code ${pcsTest.status}`);
    }
  }
  /**
   * Requests PCS access to a specific service. Required to call before accessing any PCS protected services when iCloud Advanced Data Protection is enabled.
   *
   * Mirrors timlaing/pyicloud `_request_pcs_for_service`.
   *
   * @param appName The service name to request access to (e.g. 'iclouddrive', 'photos').
   */
  async requestServiceAccess(appName) {
    var _a;
    const PCS_SLEEP_MS = 5e3;
    const PCS_MAX_RETRIES = 10;
    await this.checkPCS();
    if (!this.ICDRSDisabled) {
      this._log(LogLevel.Debug, `requestServiceAccess("${appName}"): ICDRS not disabled, PCS not required`);
      return true;
    }
    this._log(LogLevel.Info, `ADP detected (ICDRSDisabled=true) \u2014 requesting PCS cookies for "${appName}"`);
    if (!this.pcsAccess) {
      this._log(LogLevel.Debug, "Requesting PCS consent from device");
      const params = this._getSetupParams();
      const requestPcs = await this.fetch(
        `https://setup.icloud.com/setup/ws/1/enableDeviceConsentForPCS?${params.toString()}`,
        {
          headers: this.authStore.getHeaders(),
          method: "POST"
        }
      );
      const requestPcsJson = await requestPcs.json();
      if (!requestPcsJson.isDeviceConsentNotificationSent) {
        throw new Error("Unable to request PCS access \u2014 consent notification not sent");
      }
    }
    for (let i = 0; i < PCS_MAX_RETRIES && !this.pcsAccess; i++) {
      this._log(LogLevel.Debug, `Waiting for PCS consent (${i + 1}/${PCS_MAX_RETRIES})...`);
      await this.delay(PCS_SLEEP_MS);
      await this.checkPCS();
    }
    if (!this.pcsAccess) {
      throw new Error("PCS consent not granted within timeout \u2014 ensure an Apple device is online and unlocked");
    }
    for (let attempt = 0; attempt < PCS_MAX_RETRIES; attempt++) {
      const params = this._getSetupParams();
      const pcsRequest = await this.fetch(`https://setup.icloud.com/setup/ws/1/requestPCS?${params.toString()}`, {
        headers: this.authStore.getHeaders(),
        method: "POST",
        body: JSON.stringify({ appName, derivedFromUserAction: attempt === 0 })
      });
      const pcsJson = await pcsRequest.json();
      if (pcsJson.status === "success") {
        this._log(LogLevel.Info, `PCS access granted for "${appName}"`);
        return true;
      }
      if (pcsJson.message === "Requested the device to upload cookies." || pcsJson.message === "Cookies not available yet on server.") {
        this._log(LogLevel.Debug, `PCS: ${pcsJson.message} (${attempt + 1}/${PCS_MAX_RETRIES})`);
        await this.delay(PCS_SLEEP_MS);
      } else {
        throw new Error(`PCS request failed for "${appName}": ${(_a = pcsJson.message) != null ? _a : JSON.stringify(pcsJson)}`);
      }
    }
    throw new Error(`PCS cookies for "${appName}" not available after ${PCS_MAX_RETRIES} retries`);
  }
  _serviceCache = {};
  /**
   * A mapping of service names to their classes.
   * This is used by {@link iCloudService.getService} to return the correct service class.
   *
   * Note: You should **not** use this to instantiate services, use {@link iCloudService.getService} instead.
   *
   * @see {@link iCloudService.getService}
   */
  serviceConstructors = {
    account: import_account.iCloudAccountDetailsService,
    findme: import_findMy.iCloudFindMyService,
    ubiquity: import_ubiquity.iCloudUbiquityService,
    drivews: import_drive.iCloudDriveService,
    calendar: import_calendar.iCloudCalendarService,
    photos: import_photos.iCloudPhotosService,
    reminders: import_reminders.iCloudRemindersService,
    contacts: import_contacts.iCloudContactsService,
    notes: import_notes.iCloudNotesService
  };
  /**
   * Returns an instance of the specified service. Results are cached, so subsequent calls will return the same instance.
   *
   * @param service The service name to return an instance of. Must be one of the keys in {@link iCloudService.serviceConstructors}.
   * @returns The service instance for the specified service name.
   */
  getService(service) {
    var _a, _b, _c, _d;
    if (!this.serviceConstructors[service]) {
      throw new TypeError(
        `getService(service: string): 'service' was ${service.toString()}, must be one of ${Object.keys(this.serviceConstructors).join(", ")}`
      );
    }
    if (!this._serviceCache[service]) {
      const webservices = (_b = (_a = this.accountInfo) == null ? void 0 : _a.webservices) != null ? _b : {};
      const ws = webservices;
      let serviceUrl;
      if (service === "photos" || service === "reminders" || service === "notes") {
        serviceUrl = (_c = webservices.ckdatabasews) == null ? void 0 : _c.url;
      } else {
        serviceUrl = (_d = ws[service]) == null ? void 0 : _d.url;
      }
      if (!serviceUrl) {
        throw new Error(`iCloud service '${service}' is not available: URL missing \u2014 not yet authenticated?`);
      }
      this._serviceCache[service] = new this.serviceConstructors[service](this, serviceUrl);
    }
    return this._serviceCache[service];
  }
  /**
   * Validates the current session against Apple's /validate endpoint without triggering
   * a full re-authentication. Mirrors pyicloud's `_validate_token()`: sends a lightweight
   * POST /setup/ws/1/validate to check whether the existing session token is still accepted.
   * Updates accountInfo with the returned data when the session is valid.
   *
   * @returns true when Apple accepts the current session, false when it has expired or the call fails.
   */
  async validateSession() {
    if (!this.authStore.sessionToken) {
      return false;
    }
    try {
      const resp = await this.fetch("https://setup.icloud.com/setup/ws/1/validate", {
        headers: this.authStore.getHeaders(),
        method: "POST",
        body: "null"
      });
      this.authStore.extractSessionHeaders(resp);
      if (resp.status === 200) {
        try {
          this.accountInfo = await resp.json();
        } catch {
        }
        if (this.options.username) {
          this.authStore.saveCookieJar(this.options.username);
          this.authStore.saveSession(this.options.username);
        }
        this._log(LogLevel.Debug, "[keepalive] /validate \u2192 session still valid");
        return true;
      }
      this._log(LogLevel.Debug, `[keepalive] /validate \u2192 HTTP ${resp.status} \u2014 session expired`);
      return false;
    } catch (e) {
      this._log(LogLevel.Debug, "[keepalive] /validate \u2192 request failed:", String(e));
      return false;
    }
  }
  /**
   * Re-fetch iCloud webservices (accountLogin) using the current session token.
   * Mirrors pyicloud's _authenticate_with_credentials_service("find") pattern:
   * called automatically when FindMy returns 421/450/500 to get fresh service URLs.
   * Clears the service cache so getService() picks up the new URLs.
   *
   * @returns true on success, false if the session token is no longer valid.
   */
  async refreshWebservices() {
    var _a;
    if (!this.authStore.sessionToken) {
      return false;
    }
    try {
      const data = {
        accountCountryCode: this.authStore.accountCountry,
        dsWebAuthToken: this.authStore.sessionToken,
        extended_login: true,
        trustToken: (_a = this.authStore.trustToken) != null ? _a : ""
      };
      this._log(LogLevel.Debug, "[auth] refreshWebservices \u2192 POST", import_consts.SETUP_ENDPOINT);
      const response = await this.fetch(import_consts.SETUP_ENDPOINT, {
        headers: import_consts.DEFAULT_HEADERS,
        method: "POST",
        body: JSON.stringify(data)
      });
      this._log(LogLevel.Debug, "[auth] refreshWebservices response status:", response.status);
      if (response.status === 200) {
        this.authStore.processCloudSetupResponse(response, this.options.username);
        try {
          this.accountInfo = await response.json();
        } catch {
        }
        this._serviceCache = {};
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  /**
   * Re-authenticate for a specific web service.
   *
   * Apple no longer accepts the plain `appName` + `apple_id` + `password` accountLogin that
   * pyicloud's `_authenticate_with_credentials_service()` uses: with SRP and 2FA in place it
   * answers HTTP 421 every time, so that path could never repair a session — it only kept
   * posting the account password at Apple. The service-specific `X-APPLE-WEBAUTH-*` cookies
   * come back from the token-based accountLogin as well, which is what FindMy has been using
   * successfully all along.
   *
   * @param appName - Apple webservice app name (e.g. 'calendar', 'contacts', 'reminders')
   */
  async authenticateWebService(appName) {
    this._log(LogLevel.Debug, `[auth] authenticateWebService "${appName}" \u2192 refreshing webservices`);
    const refreshed = await this.refreshWebservices();
    if (!refreshed) {
      throw new Error(`WEBSERVICE_REAUTH_REQUIRED:${appName}`);
    }
  }
  /**
   * Clear all persisted session + cookie files and in-memory tokens.
   * Forces a full re-authentication (including 2FA) on the next authenticate() call.
   */
  invalidatePersistedAuth() {
    if (this.options.username) {
      this.authStore.clearPersistedSession(this.options.username);
    }
  }
  /**
   * Accept updated iCloud terms and conditions on behalf of the account holder.
   *
   * Mirrors pyicloud's `_handle_accept_terms()`: fetch the current terms version from
   * `/getTerms`, confirm it via `/repairDone` and re-run accountLogin so `accountInfo`
   * (and `termsUpdateNeeded`) reflect the new state. Apple answers these setup endpoints
   * for POST exactly as for pyicloud's GET-with-body, which native fetch cannot send.
   *
   * @returns true when Apple no longer reports `termsUpdateNeeded` afterwards.
   */
  async acceptUpdatedTerms() {
    var _a, _b, _c, _d, _e;
    const setupBase = import_consts.SETUP_ENDPOINT.replace(/\/accountLogin$/, "");
    const locale = (_c = (_b = (_a = this.accountInfo) == null ? void 0 : _a.dsInfo) == null ? void 0 : _b.languageCode) != null ? _c : "en_US";
    this._log(LogLevel.Debug, "[setup] getTerms \u2192 POST", `${setupBase}/getTerms`);
    const termsResp = await this.fetch(`${setupBase}/getTerms`, {
      headers: import_consts.DEFAULT_HEADERS,
      method: "POST",
      body: JSON.stringify({ locale })
    });
    if (!termsResp.ok) {
      throw new Error(`getTerms failed (HTTP ${termsResp.status}): ${(await termsResp.text()).slice(0, 200)}`);
    }
    const terms = await termsResp.json();
    const version = (_d = terms.iCloudTerms) == null ? void 0 : _d.version;
    if (typeof version !== "number") {
      throw new Error("getTerms did not return an iCloud terms version");
    }
    this._log(LogLevel.Debug, `[setup] repairDone \u2192 POST ${setupBase}/repairDone (acceptedICloudTerms=${version})`);
    const doneResp = await this.fetch(`${setupBase}/repairDone`, {
      headers: import_consts.DEFAULT_HEADERS,
      method: "POST",
      body: JSON.stringify({ acceptedICloudTerms: version })
    });
    const doneBody = (await doneResp.text()).slice(0, 200);
    if (!doneResp.ok) {
      throw new Error(`repairDone failed (HTTP ${doneResp.status}): ${doneBody}`);
    }
    this._log(LogLevel.Debug, `[setup] repairDone response: HTTP ${doneResp.status} ${doneBody}`);
    if (!await this.refreshWebservices()) {
      throw new Error("accountLogin after accepting the terms failed");
    }
    return ((_e = this.accountInfo) == null ? void 0 : _e.termsUpdateNeeded) !== true;
  }
  /**
   * Drop the current session token and cookies but keep the trust token, so that the next
   * authenticate() performs a full sign-in without asking for MFA again.
   *
   * Used for session recovery when Apple keeps rejecting a service session (e.g. FindMy
   * HTTP 450) although /validate and the token-based accountLogin still answer 200 — re-using
   * the same session token would just reproduce the identical state.
   */
  invalidateSession() {
    this._sessionDropped = true;
    if (this.options.username) {
      this.authStore.clearStaleSession(this.options.username);
    }
  }
  _storage;
  /**
   * Gets the storage usage data for the account.
   *
   * @param refresh Force a refresh of the storage usage data.
   * @returns The storage usage data.
   */
  async getStorageUsage(refresh = false) {
    if (!refresh && this._storage) {
      return this._storage;
    }
    const response = await this.fetch("https://setup.icloud.com/setup/ws/1/storageUsageInfo", {
      headers: this.authStore.getHeaders()
    });
    const json = await response.json();
    this._storage = json;
    return this._storage;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  LogLevel,
  iCloudServiceStatus
});
//# sourceMappingURL=index.js.map
