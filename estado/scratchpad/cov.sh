set -e
cd /home/user/MaWall/restaurant-os
MODS="payments cash-registers bills orders delivery coupons commercial inventory public-store"
for m in $MODS; do
  for f in $(ls services/api/src/$m/*.service.ts 2>/dev/null); do
    base=$(basename $f)
    # public async methods
    methods=$(grep -oP '^\s{2}async \K\w+' "$f" | sort -u)
    for mm in $methods; do
      hits=$(rg -c --glob '*.spec.ts' --glob '*.test.mjs' --glob '*.test.ts' -w "$mm" services apps packages 2>/dev/null | wc -l)
      if [ "$hits" = "0" ]; then echo "NOTEST $m/$base :: $mm"; fi
    done
  done
done
