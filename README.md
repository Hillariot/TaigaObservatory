# Taiga Observatory

Локальная станция наблюдения за болотной экосистемой. Система принимает измерения Arduino Nano и других устройств, сохраняет их в PostgreSQL, отображает историю и связывает её с записями журнала. В интерфейсе есть восемь разделов, русский и английский языки, светлая и тёмная темы.

## Запуск

Выполните эти команды в корне репозитория.

```sh
docker compose up -d --build
docker compose ps
```

Откройте `http://localhost:8080`. Для знакомства с системой выберите **Открыть демо-станцию**. Симулятор отправляет текущие значения и постепенно заполняет архив за семь дней. Метка «Демо-данные» остаётся видимой при выборе демонстрационной станции.

Администратор по умолчанию называется `admin`. При первом запуске без заданного пароля приложение генерирует случайный пароль. Он однократно появляется в `docker compose logs backend`. Чтобы задать собственные параметры, скопируйте `.env.example` в `.env` **до первого запуска**. Для постоянной эксплуатации задайте случайный `POSTGRES_PASSWORD` и отключите демонстрацию через `TAIGA_DEMO=false`, если она больше не нужна.

Другим устройствам локальной сети доступен адрес `http://<IPv4-сервера>:8080`. Compose публикует только порт Nginx. `TAIGA_BIND=127.0.0.1` ограничивает доступ этим компьютером. При подключении HTTPS-шлюза включите `TAIGA_SECURE_COOKIES=true`.

## Документация

- [Архитектура и ограничения](docs/ARCHITECTURE.md).
- [Контракт REST и примеры JSON](docs/API.md). Работающее приложение отдаёт Swagger UI на `/api/docs/index.html` и OpenAPI JSON на `/api/openapi/v1.json`.
- [Arduino Nano, ESP-01 и пример прошивки](docs/HARDWARE.md).
- [Резервное копирование и восстановление](docs/BACKUP.md).
- [Отчёт о проверках](docs/TEST-REPORT.md).
- [Скриншоты](screenshots/README.md).

## Структура

| Каталог | Содержимое |
| --- | --- |
| `backend` | ASP.NET Core 10, REST API, миграция, задания опроса и очистки |
| `frontend` | React, TypeScript, Nginx и Playwright |
| `simulator` | Python-симулятор, работающий через API |
| `firmware` | Отдельные скетчи для AVR Nano и ESP8266 |
| `tests` | Модульные проверки и интеграционный сценарий с PostgreSQL |

Первая сборка получает зависимости и базовые Docker-образы. Для полностью автономного развёртывания заранее соберите и перенесите образы командой `docker save` / `docker load`. После сборки приложение использует локальные шрифты, статические ресурсы, PostgreSQL и указанные LAN-источники.

### Запуск компонентов без Compose

Требуются .NET 10 SDK, Node.js 24, Python 3.13+ и база PostgreSQL. Укажите строку подключения в `ConnectionStrings__Taiga` или передайте `Taiga__DatabaseHost`, `Taiga__DatabasePort`, `Taiga__DatabaseName`, `Taiga__DatabaseUser` и `Taiga__DatabasePassword`. API применит миграции при старте.

```sh
dotnet run --project backend --urls http://127.0.0.1:8081
npm --prefix frontend ci
npm --prefix frontend run dev
python simulator/station.py --api http://127.0.0.1:8081
```

Vite проксирует API на порт 8081. Переменная `TAIGA_API` переопределяет этот адрес для Vite и отдельно для симулятора.
