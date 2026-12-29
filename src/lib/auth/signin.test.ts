/// <reference types="mocha" />
import { expect } from 'chai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CookieJar } from 'tough-cookie';
import iCloudService from '..';

const USER = 'test@example.com';
const REFUSAL = JSON.stringify({ iteration: 0, serviceErrors: [{ code: '-900007', suppressDismissal: false }] });
const INIT_OK = JSON.stringify({
    iteration: 1000,
    salt: Buffer.from('salt').toString('base64'),
    protocol: 's2k',
    b: Buffer.alloc(256, 7).toString('base64'),
    c: 'c',
});

interface RecordedRequest {
    url: string;
    headers: Headers;
    body: string;
}

describe('sign-in against a simulated Apple', () => {
    const realFetch = globalThis.fetch;
    let dir: string;
    let requests: RecordedRequest[];

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icloud-signin-'));
        requests = [];
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    /**
     * Create a service whose requests are answered from the given list, in order.
     *
     * @param responses - Factories for the simulated responses.
     */
    function createService(responses: (() => Response)[]): iCloudService {
        globalThis.fetch = ((url: string, init: RequestInit) => {
            requests.push({ url: String(url), headers: new Headers(init.headers), body: init.body as string });
            const next = responses.shift();
            if (!next) {
                return Promise.reject(new Error(`unexpected request: ${url}`));
            }
            // fetch-cookie files Set-Cookie headers under response.url, which is empty on a hand-made Response
            return new Promise(resolve => {
                resolve(Object.defineProperty(next(), 'url', { value: String(url) }));
            });
        }) as typeof globalThis.fetch;
        const service = new iCloudService({
            username: USER,
            password: 'secret',
            dataDirectory: dir,
            authMethod: 'srp',
            logger: () => {},
            delay: () => Promise.resolve(),
        });
        service.awaitReady.catch(() => {});
        return service;
    }

    async function authenticateError(service: iCloudService): Promise<string> {
        try {
            await service.authenticate();
        } catch (e) {
            return (e as Error).message;
        }
        throw new Error('authenticate() did not fail');
    }

    const sessionFile = (): string => path.join(dir, 'testexamplecom.session');
    const jarFile = (): string => path.join(dir, 'testexamplecom.jar.json');
    const readSession = (): Record<string, string> => JSON.parse(fs.readFileSync(sessionFile(), 'utf8'));
    const endpoints = (): string[] => requests.map(r => r.url.replace(/\?.*$/, '').replace(/^.*\/(auth|1)\//, ''));

    const ACCOUNT = {
        dsInfo: { hsaVersion: 2, dsid: '1' },
        webservices: { findme: { url: 'https://p01-fmipweb.icloud.com', status: 'active' } },
        hsaTrustedBrowser: true,
        hsaChallengeRequired: false,
    };
    const status =
        (code: number, headers?: Record<string, string>, body: string | null = null) =>
        (): Response =>
            new Response(body, { status: code, headers });
    const json = (body: unknown, code = 200, headers?: Record<string, string>): (() => Response) =>
        status(code, headers, JSON.stringify(body));
    const signinPage = status(200, undefined, '<html>');
    const initOk = status(200, undefined, INIT_OK);
    const refusal = status(400, { scnt: 'new' }, REFUSAL);
    const SIGNED_IN = { scnt: 's', 'x-apple-id-session-id': 'i', 'x-apple-session-token': 't' };

    /**
     * Write a saved session including the cookie /validate depends on.
     *
     * @param session - Content of the session file.
     */
    function saveSession(session: Record<string, string>): void {
        fs.writeFileSync(sessionFile(), JSON.stringify(session));
        const jar = new CookieJar();
        jar.setCookieSync('X-APPLE-WEBAUTH-TOKEN=x; Domain=.icloud.com; Path=/', 'https://setup.icloud.com/');
        fs.writeFileSync(jarFile(), JSON.stringify(jar.serializeSync()));
    }

    describe('saved session', () => {
        it('is reused without accountLogin, whose session token may have expired', async () => {
            saveSession({ session_token: 'expired', trust_token: 'trust' });
            const service = createService([json(ACCOUNT), json({})]);
            await service.authenticate();

            expect(service.status).to.equal('Ready');
            expect(service.accountInfo?.webservices.findme.url).to.equal('https://p01-fmipweb.icloud.com');
            expect(endpoints()).to.deep.equal(['validate', 'requestWebAccessState']);
        });

        it('is renewed with the tokens before the password is used', async () => {
            saveSession({ session_token: 'token', trust_token: 'trust' });
            const service = createService([
                status(421),
                json(ACCOUNT, 200, { 'set-cookie': 'X-APPLE-WEBAUTH-TOKEN=renewed; Domain=.icloud.com; Path=/' }),
                json({}),
            ]);
            await service.authenticate();

            expect(service.status).to.equal('Ready');
            expect(endpoints()).to.deep.equal(['validate', 'accountLogin', 'requestWebAccessState']);
            expect(JSON.parse(requests[1].body)).to.include({ dsWebAuthToken: 'token', trustToken: 'trust' });
            expect(fs.readFileSync(jarFile(), 'utf8')).to.contain('renewed');
        });

        it('leads to a full signin when neither cookies nor tokens are accepted', async () => {
            saveSession({ session_token: 'token' });
            const service = createService([
                json({ ...ACCOUNT, hsaTrustedBrowser: false }),
                status(421),
                signinPage,
                status(503),
            ]);
            expect(await authenticateError(service)).to.match(/^RATE_LIMITED: /);
            expect(endpoints()).to.deep.equal(['validate', 'accountLogin', 'authorize/signin', 'signin/init']);
        });

        it('is not validated without the iCloud login cookie', async () => {
            fs.writeFileSync(sessionFile(), JSON.stringify({ session_token: 'token' }));
            const service = createService([json(ACCOUNT), json({})]);
            await service.authenticate();
            expect(endpoints()).to.deep.equal(['accountLogin', 'requestWebAccessState']);
        });

        it('is kept when /validate answers with a server error', async () => {
            saveSession({ session_token: 'token' });
            const service = createService([status(502)]);
            expect(await authenticateError(service)).to.match(/^RATE_LIMITED: .*502 on validate/);
            expect(requests).to.have.length(1);
            expect(readSession().session_token).to.equal('token');
        });
    });

    describe('signin/init', () => {
        it('is repeated once after -900007, continuing the session of the refusal', async () => {
            fs.writeFileSync(
                sessionFile(),
                JSON.stringify({ scnt: 'old', session_id: 'old-id', trust_token: 'trust' }),
            );
            const service = createService([
                signinPage,
                status(
                    400,
                    { scnt: 'new', 'x-apple-id-session-id': 'new-id', 'set-cookie': 'aasp=fresh; Path=/' },
                    REFUSAL,
                ),
                initOk,
                status(503),
            ]);

            expect(await authenticateError(service)).to.match(/^RATE_LIMITED: .*signin\/complete/);
            expect(endpoints()).to.deep.equal(['authorize/signin', 'signin/init', 'signin/init', 'signin/complete']);
            expect(requests[1].headers.get('scnt')).to.equal('old');
            expect(requests[2].headers.get('scnt')).to.equal('new');
            expect(requests[2].headers.get('x-apple-id-session-id')).to.equal('new-id');
            expect(requests[2].headers.get('cookie')).to.equal('aasp=fresh');
            expect(JSON.parse(requests[2].body).a).to.not.equal(JSON.parse(requests[1].body).a);
            expect(JSON.parse(requests[3].body).trustTokens).to.deep.equal(['trust']);
        });

        it('is tried again later with a clean session when Apple refuses twice', async () => {
            fs.writeFileSync(sessionFile(), JSON.stringify({ scnt: 'old', trust_token: 'trust', client_id: 'auth-1' }));
            const service = createService([signinPage, refusal, refusal]);

            expect(await authenticateError(service)).to.match(/^RATE_LIMITED: .*-900007/);
            expect(requests).to.have.length(3);
            expect(readSession()).to.deep.equal({ trust_token: 'trust', client_id: 'auth-1' });
        });

        it('is tried again later on a 503', async () => {
            const service = createService([signinPage, status(503)]);
            expect(await authenticateError(service)).to.match(/^RATE_LIMITED: .*signin\/init/);
            expect(requests).to.have.length(2);
        });

        it('uses the lower-case Apple ID', async () => {
            const service = createService([signinPage, status(503)]);
            service.options.username = ' Test@Example.com';
            await authenticateError(service);
            expect(JSON.parse(requests[1].body).accountName).to.equal('test@example.com');
        });
    });

    describe('after signin/complete', () => {
        it('asks for the second factor when Apple does not trust the session', async () => {
            const service = createService([
                signinPage,
                initOk,
                json({}, 200, SIGNED_IN),
                json({ ...ACCOUNT, hsaTrustedBrowser: false }),
                json({}),
                status(200),
            ]);
            await service.authenticate();
            expect(service.status).to.equal('MfaRequested');
        });

        it('skips the second factor when the trust token satisfies it', async () => {
            const service = createService([
                signinPage,
                initOk,
                json({ authType: 'hsa2' }, 409, SIGNED_IN),
                json(ACCOUNT),
                json({}),
            ]);
            await service.authenticate();
            expect(service.status).to.equal('Ready');
        });

        it('does not ask for the second factor because of a server error', async () => {
            const service = createService([
                signinPage,
                initOk,
                json({ authType: 'hsa2' }, 409, SIGNED_IN),
                status(503),
            ]);
            expect(await authenticateError(service)).to.match(/^RATE_LIMITED: .*accountLogin/);
        });

        it('reports a refused accountLogin once and rejects authenticate()', async () => {
            const service = createService([signinPage, initOk, json({}, 200, SIGNED_IN), status(421)]);
            const reported: unknown[] = [];
            service.on('Error', e => reported.push(e));
            expect(await authenticateError(service)).to.equal('accountLogin failed (HTTP 421)');
            expect(reported).to.have.length(1);
        });
    });

    describe('second factor', () => {
        const waitingForCode = (responses: (() => Response)[]): iCloudService => {
            const service = createService(responses);
            service.options.trustDevice = true;
            Object.assign(service.authStore, { scnt: 's', sessionId: 'i', sessionToken: 't' });
            return service;
        };

        it('reports a failed accountLogin without an unhandled rejection', async () => {
            const service = waitingForCode([
                status(204),
                status(204, { 'x-apple-twosv-trust-token': 'trust' }),
                status(421),
            ]);
            const reported = new Promise<Error>(resolve => service.on('Error', resolve));
            // mocha.setup.js turns an unhandled rejection into a failure
            await service.provideMfaCode('123456');
            expect((await reported).message).to.equal('accountLogin failed (HTTP 421)');
        });

        it('accepts an SMS code answered with 412 and a repair token', async () => {
            const service = waitingForCode([
                json({}),
                json({ mode: 'sms' }),
                json({}, 412, { 'x-apple-repair-session-token': 'r' }),
                status(204, { 'x-apple-twosv-trust-token': 'trust' }),
                json(ACCOUNT),
                json({}),
            ]);
            const ready = new Promise(resolve => service.on('Ready', resolve));
            await service.requestSmsMfaCode(1);
            await service.provideMfaCode('123456');
            await ready;
        });
    });

    it('saves cookies renewed by a service, but not after the session was dropped', async () => {
        const cookie = (value: string): (() => Response) =>
            status(200, { 'set-cookie': `X-APPLE-WEBAUTH-FMIP=${value}; Domain=.icloud.com; Path=/` });
        const service = createService([cookie('first'), cookie('late')]);
        await service.fetch('https://p01-fmipweb.icloud.com/refreshClient');
        expect(fs.readFileSync(jarFile(), 'utf8')).to.contain('first');

        service.invalidateSession();
        await service.fetch('https://p01-fmipweb.icloud.com/refreshClient');
        expect(fs.existsSync(jarFile())).to.equal(false);
    });

    it('marks an unreachable Apple for a retry', async () => {
        const service = createService([
            () => {
                throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'EAI_AGAIN' } });
            },
        ]);
        expect(await authenticateError(service)).to.equal('CONNECTION_FAILED: Apple cannot be reached (EAI_AGAIN)');
    });

    it('does not replace a known session id by the session token', () => {
        const service = createService([]);
        service.authStore.sessionId = 'id';
        service.authStore.extractSessionHeaders(new Response('', { headers: { 'x-apple-session-token': 'token' } }));
        expect(service.authStore.sessionId).to.equal('id');
        expect(service.authStore.sessionToken).to.equal('token');
    });

    it('restores persisted cookies without reviving deleted or expired ones', () => {
        const url = 'https://setup.icloud.com/';
        const jar = new CookieJar();
        jar.setCookieSync('TOKEN=abc; Domain=.icloud.com; Path=/; Secure; HttpOnly; Max-Age=3600', url);
        jar.setCookieSync('HOST=1; Path=/', url);
        jar.setCookieSync('DELETED=x; Domain=.icloud.com; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT', url);
        jar.setCookieSync('ZERO=x; Path=/; Max-Age=0', url);
        jar.setCookieSync('LEGACY=""; Domain=.icloud.com; Path=/', url);
        fs.writeFileSync(jarFile(), JSON.stringify(jar.serializeSync()));

        const service = createService([]);
        service.authStore.loadCookieJar(USER);

        expect(service.authStore.cookieNamesFor(url).sort()).to.deep.equal(['HOST', 'TOKEN']);
        expect(service.authStore.cookieNamesFor('https://p01-fmipweb.icloud.com/')).to.deep.equal(['TOKEN']);
        expect(service.cookieJar.getCookiesSync(url).find(c => c.key === 'TOKEN')?.maxAge).to.equal(3600);
    });
});
