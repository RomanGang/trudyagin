module.exports = {
	apps: [
		{
			name: 'cf-tunnel',
			script: 'cloudflared.exe',
			args: '--protocol http2 tunnel --url http://localhost:3000',
			autorestart: true,
			restart_delay: 2000,
			windowsHide: false
		}
	]
};
