# Henchly skill registry

`index.json` lists skills anyone can install from a bot's settings (**Skills → Browse skills**).

## Add a skill

1. Put your skill in a public GitHub repo as a folder with one `SKILL.md` ([Agent Skills format](../README.md#skills): `name`, `description`, then the steps).
2. Open a pull request that adds one entry to `index.json`:

   ```json
   { "name": "gift-ideas", "description": "Suggest gifts that fit a person and a budget.", "url": "https://github.com/you/your-repo/tree/main/gift-ideas" }
   ```

`name` must match the `name` in the `SKILL.md`. Only `SKILL.md` is installed; other files in the folder are ignored.

## Share without the registry

Anyone can install a skill straight from its GitHub folder link: paste it in **Browse skills**. To get a skill's file, use **Share** next to it in a bot's settings.

## Use another registry

Set `HENCHLY_REGISTRY_URL` to the raw URL of your own `index.json`.
