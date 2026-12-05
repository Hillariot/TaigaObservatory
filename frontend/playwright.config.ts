import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 90000,
  use: {
    baseURL: process.env.TAIGA_WEB ?? 'http://127.0.0.1:8080',
    timezoneId: process.env.TAIGA_BROWSER_TIMEZONE ?? 'Europe/Astrakhan',
    locale: 'ru-RU',
    launchOptions: process.env.TAIGA_BROWSER ? { executablePath: process.env.TAIGA_BROWSER, args: ['--disable-crash-reporter'] } : undefined
  },
  projects: [
    { name:'desktop', use:{ ...devices['Desktop Chrome'], viewport:{width:1440,height:1000} } },
    { name:'mobile', use:{ ...devices['iPhone 13'], defaultBrowserType:'chromium', viewport:{width:390,height:844} } }
  ],
  reporter:'list',
  workers:2
});
