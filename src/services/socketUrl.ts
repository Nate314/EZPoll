import { SOCKET_PATH } from '../../shared/messages.ts';

// `apiUrl` is the server's address from config.json, which may have a path when the server is behind a proxy
// ("https://host.ts.net/ezpoll"); empty means that the server is where the page came from
export function socketUrl(apiUrl: string, pageOrigin: string): string {
  return (apiUrl || pageOrigin).replace(/\/+$/, '').replace(/^http/, 'ws') + SOCKET_PATH;
}
