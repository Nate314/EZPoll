// BASE_URL runs the suite against a server that is already up; playwright.config.ts starts one otherwise
export const PORT = Number(process.env.E2E_PORT) || 3100;

export const config = {
  baseUrl: (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, ''),
};
