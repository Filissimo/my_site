# Админка блога «Гипотезёр» (Cloudflare Worker)

Один файл, `index.js`. Секретов в репозитории нет: пароль и токен задаются в настройках воркера на Cloudflare.

## Что умеет

- вход по паролю;
- черновики лежат в закрытом хранилище Cloudflare (KV), а не в этом репозитории;
- `/preview/` показывает весь сайт так, как будто все статьи опубликованы;
- «Опубликовать» записывает страницу статьи и главную в репозиторий, GitHub Pages обновляет сайт через минуту-две;
- «Снять с публикации» и «Удалить» убирают страницу из репозитория.

## Настройка (один раз)

### 1. Токен GitHub

1. https://github.com/settings/personal-access-tokens/new
2. Название любое, срок например год.
3. Repository access: Only select repositories, выбрать `my_site`.
4. Permissions → Repository permissions → Contents: Read and write.
5. Generate token и скопировать (он показывается один раз).

### 2. Воркер

1. Cloudflare → Workers & Pages → Create → Hello World → имя, например `gipotezer-admin` → Deploy.
2. Edit code → удалить всё → вставить содержимое `worker/index.js` → Deploy.

### 3. Хранилище

1. Cloudflare → Storage & databases → KV → Create → имя `gipotezer-blog`.
2. Воркер → Settings → Bindings → Add → KV namespace → имя переменной **BLOG**, выбрать `gipotezer-blog`.

### 4. Секреты и переменные

Воркер → Settings → Variables and secrets → Add:

| Имя | Тип | Значение |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Secret | пароль для входа |
| `SESSION_SECRET` | Secret | длинная случайная строка, 40 символов и больше |
| `GITHUB_TOKEN` | Secret | токен из шага 1 |
| `GITHUB_REPO` | Text | `Filissimo/my_site` |

`GITHUB_BRANCH` по умолчанию `main`, менять не нужно.

### 5. Проверка

Открыть адрес воркера (`https://gipotezer-admin.<твой-поддомен>.workers.dev`) → войти → в списке пять черновиков. «Предпросмотр всего сайта» показывает сайт целиком.

## Если обновился код

Вставить новый `index.js` в редактор воркера → Deploy. Потом в админке «Пересобрать сайт», чтобы обновились уже опубликованные страницы.
