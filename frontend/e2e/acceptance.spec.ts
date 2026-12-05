import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const admin = process.env.TAIGA_ADMIN_USER ?? 'admin';
const password = process.env.TAIGA_ADMIN_PASSWORD;
const testStation = process.env.TAIGA_TEST_STATION;
const screenshotDir = process.env.TAIGA_SCREENSHOTS;
const paths = [
  ['overview','Обзор станции'],['climate','Микроклимат'],['cooling','Жидкостное охлаждение'],
  ['engineering','Инженерные системы'],['video','Видеонаблюдение'],['history','История измерений'],
  ['journal','Журнал наблюдений'],['admin','Администрирование']
] as const;

async function visit(page:Page,key:string,title:string) {
  await expect(page.getByLabel('Станция',{exact:true})).toBeVisible();
  const menu=page.getByRole('button',{name:'Открыть меню'});
  if(await menu.isVisible()) await menu.click();
  await page.locator('[data-page="'+key+'"]').click();
  await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
  await expect(page.getByText('Загрузка…',{exact:true})).toHaveCount(0, {timeout:15000});
}
const photo=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCioAAAAASUVORK5CYII=','base64');

test('demo, authenticated navigation, bilingual responsive pages and screenshot coverage', async ({page},info) => {
  test.skip(!password,'TAIGA_ADMIN_PASSWORD required for all sections');
  const jsErrors:string[]=[];
  page.on('pageerror',err=>jsErrors.push(err.message));
  await page.goto('/');
  await page.getByRole('button',{ name:'Открыть демо-станцию' }).click();
  await expect(page.getByRole('heading',{ name:'Обзор станции' })).toBeVisible();
  await expect(page.getByText('Демо-данные',{exact:true})).toBeVisible();
  await expect(page.getByText('Станция онлайн',{exact:true})).toBeVisible();
  await expect(page.getByRole('img',{name:'Температура',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Переключить тему'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.getByRole('button',{name:'Переключить на английский'}).click();
  await expect(page.getByRole('heading',{name:'Station overview'})).toBeVisible();
  if (screenshotDir && info.project.name==='desktop') {
    await mkdir(screenshotDir,{recursive:true});
    await page.screenshot({path:resolve(screenshotDir,'desktop-overview-en-dark.png'),fullPage:true,animations:'disabled'});
  }
  await page.getByRole('button',{name:'Switch to Russian'}).click();
  await page.getByRole('button',{name:'Переключить тему'}).click();
  if(await page.getByRole('button',{name:'Открыть меню'}).isVisible()) await page.getByRole('button',{name:'Открыть меню'}).click();
  await page.getByRole('button',{name:'Войти',exact:true}).click();
  await page.getByLabel('Имя пользователя').fill(admin);
  await page.getByLabel('Пароль').fill(password!);
  await page.getByRole('button',{name:'Войти',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Обзор станции'})).toBeVisible();
  await page.getByLabel('Станция',{exact:true}).selectOption('demo');

  for (const [key,title] of paths) {
    if (key==='admin' && testStation) await page.getByLabel('Станция',{exact:true}).selectOption(testStation);
    await visit(page,key,title);
    if (key==='video') await expect(page.getByText('Камера не подключена')).toBeVisible();
    if (key==='cooling') await expect(page.getByText('Q = ṁ × c × ΔT')).toBeVisible();
    const dimensions=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
    expect(dimensions[0]).toBeLessThanOrEqual(dimensions[1]+1);
    if(screenshotDir) {
      await mkdir(screenshotDir,{recursive:true});
      await page.evaluate(()=>document.fonts.ready);
      await page.screenshot({path:resolve(screenshotDir,info.project.name+'-'+key+'.png'),fullPage:true,animations:'disabled'});
    }
  }
  expect(jsErrors).toEqual([]);
});

test('history controls, CSV download and journal photo',async ({page},info) => {
  test.skip(!password || !testStation,'Requires an admin and a test station');
  await page.goto('/');
  await page.getByLabel('Имя пользователя').fill(admin);
  await page.getByLabel('Пароль').fill(password!);
  await page.getByRole('button',{name:'Войти',exact:true}).click();
  await expect(page.getByLabel('Станция',{exact:true})).toBeVisible();
  await page.getByLabel('Станция',{exact:true}).selectOption('demo');
  await visit(page,'history','История измерений');
  await page.getByRole('button',{name:'Неделя',exact:true}).click();
  await page.getByRole('button',{name:'Приблизить',exact:true}).first().click();
  await page.getByRole('button',{name:'Сбросить масштаб',exact:true}).first().click();
  await page.getByLabel('Агрегация').selectOption('1h');
  await page.getByRole('button',{name:'Показать',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Суточные колебания'})).toBeVisible();
  await expect(page.locator('.daily-plot').first()).toBeVisible();
  const download=page.waitForEvent('download');
  await page.getByRole('link',{name:'CSV',exact:true}).click();
  expect((await download).suggestedFilename()).toBe('taiga-demo.csv');
  await page.getByLabel('Станция',{exact:true}).selectOption(testStation!);
  await visit(page,'journal','Журнал наблюдений');
  await page.getByRole('button',{name:'Добавить запись'}).click();
  const title='Проверка фото Playwright '+info.project.name+' '+Date.now();
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Заметка').fill('Наблюдение записано через форму.');
  await page.getByLabel('Фотографии').setInputFiles({name:'moss.png',mimeType:'image/png',buffer:photo});
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  const entry=page.locator('article').filter({hasText:title});
  await expect(entry).toBeVisible();
  await entry.getByRole('button',{name:'Открыть фотографию'}).click();
  await expect(page.getByRole('dialog',{name:'Фотография'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog',{name:'Фотография'})).toHaveCount(0);
});

test('administrator registers a station and a temperature sensor', async ({page},info) => {
  test.skip(!password,'TAIGA_ADMIN_PASSWORD required');
  await page.goto('/');
  await page.getByLabel('Имя пользователя').fill(admin);
  await page.getByLabel('Пароль').fill(password!);
  await page.getByRole('button',{name:'Войти',exact:true}).click();
  await visit(page,'admin','Администрирование');
  await page.getByRole('button',{name:'Добавить станцию'}).click();
  const id='ui-'+info.project.name+'-'+Date.now();
  const stationForm=page.locator('section').filter({has:page.getByRole('heading',{name:'Новая станция'})});
  await stationForm.getByLabel('Идентификатор').fill(id);
  await stationForm.getByLabel('Название станции').fill('Станция приёмки');
  await stationForm.getByRole('button',{name:'Сохранить',exact:true}).click();
  await expect(page.getByLabel('Ключ устройства')).toHaveValue(/^[a-f0-9]{64}$/);
  await expect(page.getByLabel('Станция',{exact:true})).toHaveValue(id);
  await page.getByRole('button',{name:'Датчики',exact:true}).click();
  await page.getByRole('button',{name:'Добавить датчик'}).click();
  await page.getByLabel('Идентификатор').fill('extra-t');
  await page.getByLabel('Название датчика').fill('Дополнительный датчик');
  await page.getByLabel('Нижняя граница').fill('0');
  await page.getByLabel('Верхняя граница').fill('50');
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await expect(page.getByText('Дополнительный датчик',{exact:true})).toBeVisible();
});
