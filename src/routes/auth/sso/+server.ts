import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	buildZitadelAuthUrl,
	generatePkce,
	generateState,
	getZitadelConfig
} from '$lib/server/zitadel';
import { isSecureRequest } from '$lib/server/http';

export const GET: RequestHandler = async ({ locals, url, cookies, request }) => {
	// Jika pengguna sudah memiliki sesi lokal aktif, langsung arahkan ke dashboard
	if (locals.user) {
		throw redirect(302, '/');
	}

	const config = getZitadelConfig();
	if (!config.isConfigured) {
		throw redirect(303, '/login?error=sso_unconfigured');
	}

	const { verifier, challenge } = generatePkce();
	const state = generateState();
	const isSecure = isSecureRequest(request, url);

	// Simpan PKCE code_verifier dan state di cookie httpOnly sementara (TTL 10 menit)
	cookies.set('zitadel_oauth_verifier', verifier, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure,
		maxAge: 600
	});

	cookies.set('zitadel_oauth_state', state, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure,
		maxAge: 600
	});

	const redirectUri = config.redirectUri || `${url.origin}/api/auth/zitadel/callback`;

	// Redirect langsung ke /oauth/v2/authorize tanpa prompt=login / prompt=select_account
	const authUrl = buildZitadelAuthUrl({
		issuer: config.issuer,
		clientId: config.clientId,
		redirectUri,
		state,
		codeChallenge: challenge
	});

	throw redirect(302, authUrl);
};
