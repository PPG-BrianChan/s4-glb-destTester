const { executeHttpRequest } = require('@sap-cloud-sdk/http-client');

const API_PREFIX = '/sap/opu/odata';
const DEFAULT_PATH = '/IWFND/CATALOGSERVICE;v=2/';

module.exports = (srv) => {
    srv.on('test', async (req) => {
        const userInfo = extractTokenClaims(req);
        const destName = req.data.destName;
        const path = normalizePath(req.data.path);
        if (path === null) {
            return req.reject(400, 'Invalid path: it must stay below /sap/opu/odata (no "..", "\\", "//", "#" or absolute URLs).');
        }
        try {
            const response = await executeHttpRequest(
                { destinationName: destName, jwt: getJwt(req) },
                {
                    method: 'get',
                    url: API_PREFIX + path,
                    headers: { Accept: 'application/json' },
                    // Following redirects makes follow-redirects drop Proxy-Authorization, so the
                    // retry is rejected by the connectivity proxy with a misleading 407.
                    maxRedirects: 0,
                    validateStatus: () => true
                },
                { fetchCsrfToken: false }
            );

            const httpStatus = response.status;
            const contentType = response.headers?.['content-type'] ?? null;
            const location = response.headers?.location ?? null;
            const body = response.data;
            const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
            const readable = toReadableText(bodyStr, contentType);
            const success = httpStatus >= 200 && httpStatus < 300;

            const result = {
                success,
                message: success
                    ? 'Connection established successfully'
                    : `Backend responded with HTTP ${httpStatus}`,
                httpStatus,
                contentType,
                location,
                diagnosis: success ? null : diagnose(null, httpStatus, contentType, bodyStr, location),
                userInfo,
                responsePreview: readable?.substring(0, 500) ?? null
            };

            logOutcome(destName, result, readable);
            return result;
        }
        catch (error) {
            const reason = error.reason ?? error.rootCause ?? error.cause;
            const response = reason?.response ?? error.response;

            const httpStatus = response?.status ?? null;
            const contentType = response?.headers?.['content-type'] ?? null;
            const location = response?.headers?.location ?? null;
            const body = response?.body ?? response?.data;
            const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
            const readable = toReadableText(bodyStr, contentType);

            const result = {
                success: false,
                message: error.message,
                httpStatus,
                contentType,
                location,
                diagnosis: diagnose(error.message, httpStatus, contentType, bodyStr, location),
                userInfo,
                responsePreview: readable?.substring(0, 500) ?? null
            };

            logOutcome(destName, result, readable);
            console.error('Stack:', error.stack);
            return result;
        }
    });
};

function logOutcome(destName, result, bodyStr) {
    console.error('=== Destination Test ===');
    console.error('Destination:', destName);
    console.error('Message:', result.message);
    console.error('HTTP Status:', result.httpStatus ?? 'N/A');
    console.error('Content-Type:', result.contentType ?? 'N/A');
    console.error('Location:', result.location ?? 'N/A');
    console.error('User Info:', result.userInfo);
    console.error('Response body (first 1000 chars):', bodyStr?.substring(0, 1000) ?? 'N/A');
    console.error('Diagnosis:', result.diagnosis ?? 'N/A');
}

// SAP error pages start with large <style> blocks, which would push the actual error text out of the preview.
function toReadableText(bodyStr, contentType) {
    if (!bodyStr) return bodyStr;
    if (!contentType?.includes('html') && !/^\s*<(!doctype|html)/i.test(bodyStr)) return bodyStr;
    return bodyStr
        .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<br\s*\/?>|<\/(p|div|tr|h\d|li)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&amp;/gi, '&')
        .replace(/[ \t]+/g, ' ')
        .replace(/\s*\n\s*/g, '\n')
        .trim();
}

// Keeps user input below /sap/opu/odata so the destination can't be used to reach other backend paths.
function normalizePath(input) {
    let path = (input ?? '').trim();
    if (!path) return DEFAULT_PATH;
    if (!path.startsWith('/')) path = '/' + path;

    const pathPart = path.split('?')[0];
    let decoded;
    try {
        decoded = decodeURIComponent(pathPart);
    } catch {
        return null;
    }
    if (/[\\#\x00-\x1f]/.test(path) || /[\\\x00-\x1f]/.test(decoded)) return null;
    if (decoded.includes('//') || decoded.includes('://')) return null;
    if (decoded.split('/').some(seg => seg === '..' || seg === '.')) return null;
    return path;
}

function getJwt(req) {
    return cds.context?.user?.authInfo?.token?.jwt
        ?? req.headers?.authorization?.split(/^bearer /i)[1]
        ?? req.http?.req?.headers?.authorization?.split(/^bearer /i)[1];
}

function extractTokenClaims(req) {
    try {
        // CAP populates req.user from the verified JWT
        const user = req.user;
        if (!user || user.id === 'anonymous') return 'anonymous (no token)';

        // Try to get claims from the token info (CAP >= 7)
        const tokenInfo = user.tokenInfo ?? user._tokenInfo;
        if (tokenInfo) {
            const claims = tokenInfo.getPayload?.() ?? tokenInfo.payload;
            if (claims) {
                return [
                    `user: ${claims.user_name ?? claims.sub ?? 'N/A'}`,
                    `email: ${claims.email ?? 'N/A'}`,
                    `origin: ${claims.origin ?? 'N/A'}`,
                    `issuer: ${claims.iss ?? 'N/A'}`,
                    `scopes: ${(claims.scope ?? []).join(', ')}`,
                    `expires: ${claims.exp ? new Date(claims.exp * 1000).toISOString() : 'N/A'}`
                ].join(' | ');
            }
        }

        // Fallback: decode JWT payload from authorization header (already verified by XSUAA)
        const authHeader = req.headers?.authorization;
        if (authHeader?.startsWith('Bearer ')) {
            const parts = authHeader.split('.');
            if (parts.length === 3) {
                const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
                return [
                    `user: ${payload.user_name ?? payload.sub ?? 'N/A'}`,
                    `email: ${payload.email ?? 'N/A'}`,
                    `origin: ${payload.origin ?? 'N/A'}`,
                    `issuer: ${payload.iss ?? 'N/A'}`,
                    `scopes: ${(payload.scope ?? []).join(', ')}`,
                    `expires: ${payload.exp ? new Date(payload.exp * 1000).toISOString() : 'N/A'}`
                ].join(' | ');
            }
        }

        // Minimal fallback from CAP user object
        return `user: ${user.id} | roles: ${[...user._roles ?? []].join(', ')}`;
    } catch (e) {
        return `Failed to extract token claims: ${e.message}`;
    }
}

function diagnose(message, httpStatus, contentType, body, location) {
    if (httpStatus >= 300 && httpStatus < 400) {
        return `HTTP ${httpStatus} — The backend answered with a redirect to: ${location ?? '(no Location header)'}. `
             + 'The Cloud Connector and the backend were reached; the call did not fail here. '
             + 'Note that if redirects are followed, follow-redirects strips the Proxy-Authorization header '
             + 'on a cross-host redirect and axios does not restore the bearer proxy token, so the retry '
             + 'is rejected by the connectivity proxy with a misleading HTTP 407. '
             + 'If the Location points at an identity provider, Principal Propagation did not produce a '
             + 'logged-on SAP user — check SAML2 trust and user mapping in the backend.';
    }

    // SAML redirect — most common PP failure
    if (body?.includes('SAMLRequest') || body?.includes('login.microsoftonline.com') || body?.includes('accounts.sap.com')) {
        return 'Backend returned a SAML login page instead of data. '
             + 'Principal Propagation is not working. '
             + 'Check: (1) Cloud Connector has PP enabled for this system, '
             + '(2) CC system certificate is trusted in backend STRUST, '
             + '(3) SAML2 trusted provider is configured in backend, '
             + '(4) User mapping rules resolve the propagated identity to an SAP user.';
    }

    // Almost always a redirect that was followed after Proxy-Authorization had been stripped.
    if (httpStatus === 407) {
        return 'HTTP 407 — Rejected by the BTP connectivity proxy. '
             + 'This is usually a symptom, not the cause: the backend answered the first request with a '
             + 'redirect, the Proxy-Authorization header was dropped while following it, and the retry '
             + 'was refused by the proxy. Re-run with redirects disabled to see the real response. '
             + 'If no redirect is involved, verify the connectivity service binding and that the '
             + 'destination and connectivity instances are in the same subaccount.';
    }

    if (httpStatus === 401) {
        return 'HTTP 401 — Backend rejected authentication. '
             + 'Check: (1) Propagated user maps to a valid SAP user (SAML2 transaction), '
             + '(2) SAP user is not locked (SU01), '
             + '(3) SICF service has SAML2 login handler enabled, '
             + '(4) Clock skew between BTP and backend (SAML assertions expire in ~5 min).';
    }

    if (httpStatus === 403) {
        return 'HTTP 403 — User authenticated but lacks authorization. '
             + 'Check SU53 for the mapped SAP user and verify S_SERVICE authorization.';
    }

    if (httpStatus === 404) {
        return 'HTTP 404 — The backend was reached but the path does not exist. '
             + 'Check: (1) the path is correct, including the version suffix (e.g. ";v=2"), '
             + '(2) the service is registered and active in /IWFND/MAINT_SERVICE, '
             + '(3) the ICF node is active in SICF.';
    }

    if (httpStatus === 500) {
        return 'HTTP 500 — Backend ABAP error. '
             + 'Check ST22 for short dumps and SM21 for system log entries.';
    }

    if (httpStatus === 502 || httpStatus === 503) {
        return 'HTTP ' + httpStatus + ' — Cloud Connector or backend unreachable. '
             + 'Check: (1) CC is connected to the subaccount, '
             + '(2) Virtual host mapping exists for this destination URL, '
             + '(3) Backend system is running.';
    }

    if (contentType?.includes('text/html')) {
        return 'Backend returned HTML instead of OData JSON (content-type: ' + contentType + '). '
             + 'This usually means an authentication redirect or error page. '
             + 'Check the response body preview for details.';
    }

    if (message?.includes('ETIMEDOUT') || message?.includes('ECONNREFUSED') || message?.includes('ENOTFOUND')) {
        const code = message.match(/(ETIMEDOUT|ECONNREFUSED|ENOTFOUND)/)?.[0];
        return code + ' — Cannot reach the backend. '
             + 'Check: (1) Cloud Connector is running, '
             + '(2) Destination proxy type is OnPremise, '
             + '(3) Backend host/port is correct.';
    }

    if (message?.includes('certificate') || message?.includes('SSL') || message?.includes('TLS')) {
        return 'SSL/TLS certificate error. '
             + 'Check: (1) Cloud Connector system certificate validity, '
             + '(2) Backend STRUST SSL certificates, '
             + '(3) Destination URL uses correct protocol (http vs https).';
    }

    return message || 'Unknown error — check application logs for full response details.';
}