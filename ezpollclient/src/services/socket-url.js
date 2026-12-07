// socket.io-client reads any path in its URL as a namespace, not as where the server is mounted.
// Split api_url so a server behind a path prefix works:
// "https://host.ts.net/ezpoll" -> io("https://host.ts.net", { path: "/ezpoll/socket.io" }).
export function socketTarget(apiUrl) {
    const url = new URL(apiUrl);
    return { origin: url.origin, path: url.pathname.replace(/\/+$/, '') + '/socket.io' };
}
