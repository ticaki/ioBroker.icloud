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
            return Promise.resolve(Object.defineProperty(next(), 'url', { value: String(url) }));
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

    it('repeats signin/init once after -900007, continuing the session of the refusal', async () => {
        fs.writeFileSync(sessionFile(), JSON.stringify({ scnt: 'old', session_id: 'old-id', trust_token: 'trust' }));
        const service = createService([
            () =>
                new Response(REFUSAL, {
                    status: 400,
                    headers: { scnt: 'new', 'x-apple-id-session-id': 'new-id', 'set-cookie': 'aasp=fresh; Path=/' },
                }),
            () => new Response(INIT_OK, { status: 200 }),
            () => new Response('busy', { status: 503 }),
        ]);

        expect(await authenticateError(service)).to.match(/^RATE_LIMITED: .*signin\/complete/);
        expect(requests.map(r => r.url.replace(/^.*\/auth\//, '').replace(/\?.*$/, ''))).to.deep.equal([
            'signin/init',
            'signin/init',
            'signin/complete',
        ]);
        expect(requests[0].headers.get('scnt')).to.equal('old');
        expect(requests[1].headers.get('scnt')).to.equal('new');
        expect(requests[1].headers.get('x-apple-id-session-id')).to.equal('new-id');
        expect(requests[1].headers.get('cookie')).to.equal('aasp=fresh');
        expect(JSON.parse(requests[1].body).a).to.not.equal(JSON.parse(requests[0].body).a);
        expect(JSON.parse(requests[2].body).trustTokens).to.deep.equal(['trust']);
    });

    it('asks for a delayed retry with a clean session when Apple refuses twice', async () => {
        fs.writeFileSync(sessionFile(), JSON.stringify({ scnt: 'old', trust_token: 'trust', client_id: 'auth-1' }));
        const refuse = (): Response => new Response(REFUSAL, { status: 400, headers: { scnt: 'new' } });
        const service = createService([refuse, refuse]);

        expect(await authenticateError(service)).to.match(/^RATE_LIMITED: .*-900007/);
        expect(requests).to.have.length(2);
        expect(JSON.parse(fs.readFileSync(sessionFile(), 'utf8'))).to.deep.equal({
            trust_token: 'trust',
            client_id: 'auth-1',
        });
    });

    it('asks for a delayed retry on a 503 from signin/init', async () => {
        const service = createService([() => new Response('<html>503</html>', { status: 503 })]);
        expect(await authenticateError(service)).to.match(/^RATE_LIMITED: .*signin\/init/);
        expect(requests).to.have.length(1);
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
