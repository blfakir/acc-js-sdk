/*
Copyright 2023 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
*/


/**********************************************************************************
 *
 * Unit tests for IMS Bearer Token authentication
 *
 *********************************************************************************/
const sdk = require('../src/index.js');
const Mock = require('./mock.js').Mock;

describe('IMS Bearer Toekn', function () {

    async function makeImsClient(options) {
        const connectionParameters = sdk.ConnectionParameters.ofImsBearerToken("http://acc-sdk:8080", "ey...", options);
        const client = await sdk.init(connectionParameters);
        if (!options || !options.transport) // allow tests to explicitely set the transport
          client._transport = jest.fn();
        return client;
      }

    it('Should logon with IMS Bearer Token', async () => {
        const client = await makeImsClient();
        // No "Logon" API call is made when using IMS Bearer Token
        //client._transport.mockReturnValueOnce(Mock.LOGON_RESPONSE);
        await client.NLWS.xtkSession.logon();
        expect(client.isLogged()).toBe(true);
    });

    it('Should logn with IMS bearer token and save the server Info cache', async () => {
        const client = await makeImsClient({serverInfoCacheTTL: 1000, sessionInfo: true});
        client._transport = jest.fn();
        const putSpy = jest.spyOn(client._serverInfoCache, "put");
        client.test = jest.fn(() => Promise.resolve({build: "8.9.1"}))
        client._transport.mockImplementationOnce(() => {
            return Mock.GET_XTK_SESSION_SCHEMA_RESPONSE;
        });

        client._transport.mockImplementationOnce(() => {
            return Mock.GET_USER_INFO_RESPONSE;
        });

        client.test = jest.fn(() => Promise.resolve({build: "8.9.1"}))
        client._transport.mockImplementationOnce(() => {
            return Mock.GET_XTK_SESSION_SCHEMA_RESPONSE;
        });

        client._transport.mockImplementationOnce(() => {
            return Mock.GET_USER_INFO_RESPONSE;
        });

        await client.NLWS.xtkSession.logon();
        expect(client.isLogged()).toBe(true);
        expect(putSpy).toHaveBeenCalledWith("sessionInfo", {
            "serverInfo": {
                "buildNumber": "8.9.1",
                "instanceName": "undefined"
            },
            "userInfo": {
                "datakitInDatabase": "true",
                "homeDir": "",
                "installed-package": [
                    {
                        "name": "WebUI",
                        "namespace": "cus"
                    },
                    {
                        "name": "views_2024_02_15T05_29_07Z",
                        "namespace": "cus"
                    },
                    {
                        "name": "PKG3",
                        "namespace": "cus"
                    },
                    {
                        "name": "views_2024_02_15T05_30_50Z",
                        "namespace": "cus"
                    },
                    {
                        "name": "core",
                        "namespace": "nms"
                    }
                ],
                "instanceLocale": "en",
                "locale": "en",
                "login": "admin",
                "login-group": {
                    "id": "1060"
                },
                "login-right": {
                    "right": "admin"
                },
                "loginCS": "Administrator (admin)",
                "loginId": "1059",
                "noConsoleCnx": "false",
                "orgUnitId": "0",
                "theme": "",
                "timezone": "Europe/Paris"
            }
        });
    })
    it ("should handle the case where the get serverInfo from cache fails", async () => {
        const client = await makeImsClient({serverInfoCacheTTL: 1000, sessionInfo: true});
        client._serverInfoCache.get = jest.fn(() => Promise.reject(new Error("Cache error")));
        client._transport.mockImplementationOnce(() => {
            return Mock.GET_XTK_SESSION_SCHEMA_RESPONSE;
        });

        client._transport.mockImplementationOnce(() => {
            return Mock.GET_USER_INFO_RESPONSE;
        });

        client.test = jest.fn(() => Promise.resolve({build: "8.9.1"}))

        client._transport.mockImplementationOnce(() => {
            return Mock.GET_USER_INFO_RESPONSE;
        });
        await client.NLWS.xtkSession.logon();
        expect(client._serverInfoCache.get).toHaveBeenCalledWith("sessionInfo");
        expect(client._transport).toHaveBeenCalledTimes(2);
        expect(client.isLogged()).toBe(true);
    });

    describe('Server info cache TTL', () => {
        async function makeSessionInfoClient(options) {
            const client = await makeImsClient({
                sessionInfo: true,
                noStorage: true,
                entityCacheTTL: 600000,
                methodCacheTTL: 600000,
                ...options
            });
            client.test = jest.fn().mockResolvedValue({build: "8.9.1"});
            client._transport.mockReturnValueOnce(Mock.GET_XTK_SESSION_SCHEMA_RESPONSE);
            client._transport.mockReturnValue(Mock.GET_USER_INFO_RESPONSE);
            return client;
        }

        it.each([
            {},
            {serverInfo: {buildNumber: "stale"}},
            {userInfo: {login: "stale"}}
        ])('Should replace structurally invalid cached session info: %p', async (cached) => {
            const client = await makeSessionInfoClient({serverInfoCacheTTL: 60000});
            await client._serverInfoCache.put("sessionInfo", cached);
            const removeSpy = jest.spyOn(client._serverInfoCache, "remove");
            const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
            try {
                await client.logon();

                expect(client.isLogged()).toBe(true);
                expect(client.application.operator.login).toBe("admin");
                expect(client.application.buildNumber).toBe("8.9.1");
                expect(client.application.packages).toContain("nms:core");
                expect(removeSpy).toHaveBeenCalledWith("sessionInfo");
                await expect(client._serverInfoCache.get("sessionInfo")).resolves.toEqual(client.getSessionInfo());

                await client.logon();
                expect(client._transport).toHaveBeenCalledTimes(2);
                expect(client.test).toHaveBeenCalledTimes(1);
                expect(warnSpy).toHaveBeenCalledTimes(1);
            } finally {
                warnSpy.mockRestore();
            }
        });

        it.each([false, true])('Should await cache eviction and recover when eviction fails: %p', async (fails) => {
            const client = await makeSessionInfoClient({serverInfoCacheTTL: 60000});
            const readError = new Error("Cache read failed");
            const evictionError = new Error("Cache eviction failed");
            jest.spyOn(client._serverInfoCache, "get").mockRejectedValueOnce(readError);
            let evictionFinished = false;
            const removeSpy = jest.spyOn(client._serverInfoCache, "remove").mockImplementation(async () => {
                await Promise.resolve();
                evictionFinished = true;
                if (fails)
                    throw evictionError;
            });
            client.test.mockImplementation(async () => {
                expect(evictionFinished).toBe(true);
                return {build: "8.9.1"};
            });
            const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
            try {
                await client.logon();

                expect(client.isLogged()).toBe(true);
                expect(client.application.operator.login).toBe("admin");
                expect(client._transport).toHaveBeenCalledTimes(2);
                expect(removeSpy).toHaveBeenCalledWith("sessionInfo");
                expect(warnSpy).toHaveBeenCalledWith(expect.any(String), readError);
                expect(warnSpy).toHaveBeenCalledTimes(fails ? 2 : 1);
                if (fails)
                    expect(warnSpy).toHaveBeenCalledWith(expect.any(String), evictionError);
            } finally {
                warnSpy.mockRestore();
            }
        });

        it('Should propagate fresh retrieval errors after discarding invalid cached session info', async () => {
            const client = await makeSessionInfoClient({serverInfoCacheTTL: 60000});
            await client._serverInfoCache.put("sessionInfo", {});
            const networkError = new Error("Server unavailable");
            client.test.mockRejectedValue(networkError);
            const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
            try {
                await expect(client.logon()).rejects.toBe(networkError);
                await expect(client._serverInfoCache.get("sessionInfo")).resolves.toBeUndefined();
            } finally {
                warnSpy.mockRestore();
            }
        });

        it.each([{}, {serverInfoCacheTTL: undefined}])('Should bypass caching when the TTL is undefined: %p', async (options) => {
            const client = await makeSessionInfoClient(options);
            await client._serverInfoCache.put("sessionInfo", {});
            const getSpy = jest.spyOn(client._serverInfoCache, "get");
            const putSpy = jest.spyOn(client._serverInfoCache, "put");

            await client.logon();
            await client.logon();

            expect(client.isLogged()).toBe(true);
            expect(client.application.operator.login).toBe("admin");
            expect(client.application.packages).toContain("nms:core");
            expect(client.test).toHaveBeenCalledTimes(2);
            expect(client._transport).toHaveBeenCalledTimes(3);
            expect(getSpy).not.toHaveBeenCalled();
            expect(putSpy).not.toHaveBeenCalled();
        });

        it.each([60000, () => 60000])('Should reuse cached session info on repeated logon without fetching user info: %p', async (serverInfoCacheTTL) => {
            const client = await makeSessionInfoClient({serverInfoCacheTTL});
            await expect(client._serverInfoCache.get("sessionInfo")).resolves.toBeUndefined();

            await client.logon();

            const sessionInfo = client.getSessionInfo();
            expect(client.isLogged()).toBe(true);
            expect(client._transport).toHaveBeenCalledTimes(2);
            expect(client.test).toHaveBeenCalledTimes(1);
            await expect(client._serverInfoCache.get("sessionInfo")).resolves.toEqual(sessionInfo);

            client._transport.mockClear();
            client.test.mockClear();
            await client.logon();

            expect(client.isLogged()).toBe(true);
            expect(client.getSessionInfo()).toEqual(sessionInfo);
            expect(client._transport).not.toHaveBeenCalled();
            expect(client.test).not.toHaveBeenCalled();    
        });

        it.each([1000, 0, null])('Should honor a numeric or null TTL: %p', async (serverInfoCacheTTL) => {
            const now = jest.spyOn(Date, "now").mockReturnValue(1000000);
            try {
                const client = await makeSessionInfoClient({serverInfoCacheTTL});
                const ttl = serverInfoCacheTTL ?? 300000;

                await client.logon();
                const cached = client._serverInfoCache._cache.sessionInfo;
                expect(cached.expiresAt - cached.cachedAt).toBe(ttl);
                await client.logon();
                expect(client.test).toHaveBeenCalledTimes(ttl === 0 ? 2 : 1);
                expect(client._transport).toHaveBeenCalledTimes(ttl === 0 ? 3 : 2);
                expect(client.application.operator.login).toBe("admin");
                expect(client.application.packages).toContain("nms:core");

                now.mockReturnValue(1000000 + ttl);
                await client.logon();
                expect(client.test).toHaveBeenCalledTimes(ttl === 0 ? 3 : 2);
            } finally {
                now.mockRestore();
            }
        });

        it.each([1000, 0, null, undefined])('Should resolve a TTL function returning %p', async (value) => {
            const serverInfoCacheTTL = jest.fn().mockReturnValue(value);
            const client = await makeSessionInfoClient({serverInfoCacheTTL});

            await client.logon();

            const cached = client._serverInfoCache._cache.sessionInfo;
            expect(cached.expiresAt - cached.cachedAt).toBe(value ?? 300000);
            expect(serverInfoCacheTTL).toHaveBeenCalledTimes(1);
            expect(serverInfoCacheTTL).toHaveBeenCalledWith("sessionInfo");
        });

        it.each([NaN, Infinity, "1000"])('Should reject an invalid static TTL: %p', async (serverInfoCacheTTL) => {
            await expect(makeSessionInfoClient({serverInfoCacheTTL})).rejects.toThrow("Invalid TTL value");
        });

        it('Should reject an invalid TTL function result', async () => {
            const client = await makeSessionInfoClient({serverInfoCacheTTL: () => "1000"});
            await expect(client.logon()).rejects.toThrow("Invalid TTL value");
        });

        it('Should not fetch session info unless requested', async () => {
            const serverInfoCacheTTL = jest.fn().mockReturnValue(1000);
            const client = await makeImsClient({serverInfoCacheTTL});
            const getSpy = jest.spyOn(client._serverInfoCache, "get");
            const putSpy = jest.spyOn(client._serverInfoCache, "put");

            await client.logon();

            expect(client.isLogged()).toBe(true);
            expect(client._transport).not.toHaveBeenCalled();
            expect(serverInfoCacheTTL).not.toHaveBeenCalled();
            expect(getSpy).not.toHaveBeenCalled();
            expect(putSpy).not.toHaveBeenCalled();
        });
    });

    // The logoff API invalidates the session created on the server side and does not invalidate 
    // the bearer token. To invalidate the bearer token, IMS should be used
    it('Should logoff', async () => {
        const client = await makeImsClient();
        await client.NLWS.xtkSession.logon();

        client._transport.mockReturnValueOnce(Mock.LOGOFF_RESPONSE);
        await client.NLWS.xtkSession.logoff();
        expect(client.isLogged()).toBe(false);

        expect(client._transport).toHaveBeenCalledTimes(1);
        const calls = client._transport.mock.calls;
        expect(calls[0][0].headers).toMatchObject({
            "ACC-SDK-Auth": "ImsBearerToken",
            "Authorization": "Bearer ey..."
        });
        expect(calls[0][0].headers["X-Security-Token"]).toBeUndefined();
        expect(calls[0][0].headers["X-Session-Token"]).toBeUndefined();
    });

    it('Should call API with Bearer Token', async () => {
        const client = await makeImsClient();
        await client.NLWS.xtkSession.logon();

        // Get Option
        client._transport.mockReturnValueOnce(Mock.GET_XTK_SESSION_SCHEMA_RESPONSE);
        client._transport.mockReturnValueOnce(Mock.GET_DATABASEID_RESPONSE);
        var databaseId = await client.getOption("XtkDatabaseId");
        expect(databaseId).toBe("uFE80000000000000F1FA913DD7CC7C480041161C");

        // Check that headers were correctly populated for both calls
        expect(client._transport).toHaveBeenCalledTimes(2);
        const calls = client._transport.mock.calls;
        expect(calls[0][0].headers).toMatchObject({
            "ACC-SDK-Auth": "ImsBearerToken",
            "ACC-SDK-Call-Internal": "1",
            "Authorization": "Bearer ey..."
        });
        expect(calls[0][0].headers["X-Security-Token"]).toBeUndefined();
        expect(calls[0][0].headers["X-Session-Token"]).toBeUndefined();

        expect(calls[1][0].headers).toMatchObject({
            "ACC-SDK-Auth": "ImsBearerToken",
            "Authorization": "Bearer ey..."
        });
        expect(calls[1][0].headers["ACC-SDK-Call-Internal"]).toBeUndefined();
        expect(calls[1][0].headers["X-Security-Token"]).toBeUndefined();
        expect(calls[1][0].headers["X-Session-Token"]).toBeUndefined();
    });

    it("Expired session refresh client callback", async () => {

        const refreshClient = async (client) => {
            const connectionParameters = sdk.ConnectionParameters.ofImsBearerToken("http://acc-sdk:8080", "ey2...", options);
            client.reinit(connectionParameters);
            await client.NLWS.xtkSession.logon();
            return client;
        };

        const transport = jest.fn();
        const options = {
            transport: transport,
            refreshClient: refreshClient,
        };
        const connectionParameters = sdk.ConnectionParameters.ofImsBearerToken("http://acc-sdk:8080", "ey1...", options);
        const client = await sdk.init(connectionParameters);
        await client.NLWS.xtkSession.logon();

        client._transport.mockReturnValueOnce(Promise.resolve(`XSV-350008 Session has expired or is invalid. Please reconnect.`));
        client._transport.mockReturnValueOnce(Mock.GET_XTK_SESSION_SCHEMA_RESPONSE);
        client._transport.mockReturnValueOnce(Mock.GET_DATABASEID_RESPONSE);
        var databaseId = await client.getOption("XtkDatabaseId");
        expect(databaseId).toBe("uFE80000000000000F1FA913DD7CC7C480041161C");
        const lastCall = client._transport.mock.calls[client._transport.mock.calls.length - 1];
        expect(lastCall[0].headers).toMatchObject({
            "ACC-SDK-Auth": "ImsBearerToken",
            "Authorization": "Bearer ey2..."
        });
        expect(lastCall[0].headers["X-Security-Token"]).toBeUndefined();
        expect(lastCall[0].headers["X-Session-Token"]).toBeUndefined();
    });


    it("Should call ping API", async () => {
        const client = await makeImsClient();
        await client.NLWS.xtkSession.logon();

        client._transport.mockReturnValueOnce(Mock.PING);
        const ping = await client.ping();
        expect(ping.status).toBe("OK");
        expect(ping.timestamp).toBe("2021-08-27 15:43:48.862Z");

        const lastCall = client._transport.mock.calls[client._transport.mock.calls.length - 1];
        expect(lastCall[0].headers).toMatchObject({
            "ACC-SDK-Auth": "ImsBearerToken",
            "Authorization": "Bearer ey..."
        });
        expect(lastCall[0].headers["X-Security-Token"]).toBeUndefined();
        expect(lastCall[0].headers["X-Session-Token"]).toBeUndefined();
    });

    it("Should call mcPing API", async () => {
        const client = await makeImsClient();
        await client.NLWS.xtkSession.logon();

        client._transport.mockReturnValueOnce(Mock.MC_PING);
        const ping = await client.mcPing();
        expect(ping.status).toBe("Ok");

        const lastCall = client._transport.mock.calls[client._transport.mock.calls.length - 1];
        expect(lastCall[0].headers).toMatchObject({
            "ACC-SDK-Auth": "ImsBearerToken",
            "Authorization": "Bearer ey..."
        });
        expect(lastCall[0].headers["X-Security-Token"]).toBeUndefined();
        expect(lastCall[0].headers["X-Session-Token"]).toBeUndefined();
    });

    it("Should allow to use the application object", async () => {
        const client = await makeImsClient();
        await client.NLWS.xtkSession.logon();
        const application = client.application;
        expect(application).toBeDefined();

        client._transport.mockReturnValueOnce(Mock.GET_NMS_EXTACCOUNT_SCHEMA_RESPONSE);
        const schema = await application.getSchema("nms:extAccount");
        expect(schema).toBeDefined();
        expect(schema.name).toBe("extAccount");

        // But the application object does not have any info about packages
        // since we are using a bearer token. Packages are only available
        // when using one of the Logon methods (Logno or BearertokenLogon)
        expect(application.packages).toBeUndefined();
    });

    it('Should logon with IMS Bearer Token and return session info. No version string or date', async () => {
        const client = await makeImsClient({ sessionInfo: true });
        // As session info is asked, GetUserInfo and /r/test will be called
        client._transport.mockReturnValueOnce(Promise.resolve(`<redir status='OK' build='9236' sha1='cc45440' instance='xxx_mkt_prod1' sourceIP='193.104.215.11' host='xxxol.campaign.adobe.com' localHost='xxxol-mkt-prod1-1'/>`));
        client._transport.mockReturnValueOnce(Mock.GET_XTK_SESSION_SCHEMA_RESPONSE);
        client._transport.mockReturnValueOnce(Mock.GET_USER_INFO_RESPONSE);
        await client.NLWS.xtkSession.logon();
        expect(client.isLogged()).toBe(true);
        expect(client.application.buildNumber).toBe("9236");
        expect(client.application.version).toBe(undefined);
        expect(client.application.instanceName).toBe("xxx_mkt_prod1");
        expect(client.application.operator.login).toBe("admin");
    });

    it('Should logon with IMS Bearer Token and return session info', async () => {
        const client = await makeImsClient({ sessionInfo: true });
        // As session info is asked, GetUserInfo and /r/test will be called
        client._transport.mockReturnValueOnce(Promise.resolve(`<redir status='OK' date='2021-08-27 08:02:07.963-07' version='8.5.1' build='9236' sha1='cc45440' instance='xxx_mkt_prod1' sourceIP='193.104.215.11' host='xxxol.campaign.adobe.com' localHost='xxxol-mkt-prod1-1'/>`));
        client._transport.mockReturnValueOnce(Mock.GET_XTK_SESSION_SCHEMA_RESPONSE);
        client._transport.mockReturnValueOnce(Mock.GET_USER_INFO_RESPONSE);
        await client.NLWS.xtkSession.logon();
        expect(client.isLogged()).toBe(true);
        expect(client.application.buildNumber).toBe("9236");
        expect(client.application.version).toBe("8.5.1");
    });

    it('Should logon with IMS Bearer Token and return session info. Build number is missing from /r/test', async () => {
        const client = await makeImsClient({ sessionInfo: true });
        // As session info is asked, GetUserInfo and /r/test will be called
        client._transport.mockReturnValueOnce(Promise.resolve(`<redir status='OK' date='2021-08-27 08:02:07.963-07'/>`));
        client._transport.mockReturnValueOnce(Mock.GET_XTK_SESSION_SCHEMA_RESPONSE);
        client._transport.mockReturnValueOnce(Mock.GET_USER_INFO_RESPONSE);
        client._transport.mockReturnValueOnce(Promise.resolve(`<?xml version='1.0'?>
        <SOAP-ENV:Envelope xmlns:xsd='http://www.w3.org/2001/XMLSchema' xmlns:xsi='http://www.w3.org/2001/XMLSchema-instance' xmlns:ns='urn:xtk:session' xmlns:SOAP-ENV='http://schemas.xmlsoap.org/soap/envelope/'>
        <SOAP-ENV:Body>
            <GetOptionResponse xmlns='urn:xtk:session' SOAP-ENV:encodingStyle='http://schemas.xmlsoap.org/soap/encoding/'>
                <pstrValue xsi:type='xsd:string'>9999</pstrValue>
                <pbtType xsi:type='xsd:byte'>6</pbtType>
            </GetOptionResponse>
        </SOAP-ENV:Body>
        </SOAP-ENV:Envelope>`));
        // As build number is missing getOption will be called
        await client.NLWS.xtkSession.logon();
        expect(client.isLogged()).toBe(true);
        expect(client.application.buildNumber).toBe("9999");
    });

    it('Should fail to logon with IMS Bearer Token because build number is missing', async () => {
        const client = await makeImsClient({ sessionInfo: true });
        // As session info is asked, GetUserInfo and /r/test will be called
        client._transport.mockReturnValueOnce(Promise.resolve(`<redir status='OK' date='2021-08-27 08:02:07.963-07'/>`));
        client._transport.mockReturnValueOnce(Mock.GET_XTK_SESSION_SCHEMA_RESPONSE);
        client._transport.mockReturnValueOnce(Mock.GET_USER_INFO_RESPONSE);
        client._transport.mockReturnValueOnce(Mock.GET_OPTION_NOTFOUND_RESPONSE);
        // As build number is missing getOption will be called
        await expect(async() => {
            await client.NLWS.xtkSession.logon();
        }).rejects.toMatchObject({ errorCode: "SDK-000007" });
    });

});
