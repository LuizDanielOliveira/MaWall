# Studio material palettes

These JSON files hold authored sRGB colors for the salon's physical materials,
lighting, equipment, avatars, default room themes and scene markers. Keys describe
their use, such as `sconceGlow`, `chefHatPleat`, `oliveBarkHighlight` and
`cashierTie`. Changing a value updates every use of that token in its asset family.

The values remain serializable color strings: Three.js materials, vertex-color
batches, SVG previews and saved appearance defaults share the same colors without
requiring a DOM or resolving CSS custom properties. User-selected appearance
colors still take precedence over these defaults. The surrounding application UI
continues to use its own CSS theme.

Each renderer imports only its palette. There is deliberately no aggregate import
that would load all furniture, editor and equipment data with the classic map.
The extraction preserves all 583 original color references exactly; geometry,
material properties, lighting intensity and animation settings are unchanged.
