# Резервное копирование и восстановление

Резервная копия PostgreSQL включает станции, хеши пользователей и ключей, историю, журнал и фотографии. Копируйте также локальный `.env` в закрытое хранилище. Команды используют Docker Compose из корня репозитория.

## Копия

Создайте локальный каталог `backups`. Дамп строится консистентно при работающем приложении и может выполняться по расписанию средствами хоста.

```sh
docker compose exec -T db pg_dump -U taiga -d taiga -Fc -f /tmp/taiga.dump
docker compose cp db:/tmp/taiga.dump ./backups/taiga.dump
docker compose exec -T db rm /tmp/taiga.dump
```

Том `keys` подписывает браузерные сеансы. При восстановлении базы на другом хосте пользователи могут войти заново. Если требуется сохранить сеансы, копируйте том ключей вместе с дампом и храните его как секрет.

## Восстановление в новый проект

Выберите свободный порт, например `TAIGA_PORT=8085` в окружении. Для проверки восстановления используйте отдельное имя Compose-проекта. Сначала поднимите только чистую базу, чтобы миграции не пересеклись со схемой из дампа.

```sh
docker compose -p taiga-restore up -d --wait db
docker compose -p taiga-restore cp ./backups/taiga.dump db:/tmp/taiga.dump
docker compose -p taiga-restore exec -T db pg_restore -U taiga -d taiga --no-owner --exit-on-error /tmp/taiga.dump
docker compose -p taiga-restore exec -T db rm /tmp/taiga.dump
docker compose -p taiga-restore up -d --build
docker compose -p taiga-restore ps
```

После восстановления проверьте вход, станцию, несколько исторических периодов и фотографию из журнала. Архив в формате `-Fc` переносится двоично, поэтому в примере используется `docker compose cp`. Для подключения восстановленного проекта к сети оборудования используйте исходные ключи устройств или ротируйте их из администрирования.
