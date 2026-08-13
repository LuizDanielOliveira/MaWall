# Intentionally empty Vite environment directory

Release-candidate frontend builds point Vite's `envDir` here. Keep this
directory free of `.env`, `.env.local`, `.env.*`, and `.env.*.local` files.
The build contract rejects any such file, so ignored developer configuration
cannot change a candidate artifact.
