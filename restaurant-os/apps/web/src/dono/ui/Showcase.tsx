/**
 * VITRINE DAS PECAS (so desenvolvimento): `/dono?vitrine=1`.
 *
 * Todas as pecas em todos os estados, para a sonda fotografar e medir
 * (`?tema=claro|escuro` fixa o tema; a ficha "Tema" troca na hora). As
 * frases sao as reais da Fatia 1 (`showcase/texts.pt-BR.ts`). O desenho da
 * propria vitrine e estilo em linha: nada dele entra no CSS do app.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Banner } from "./Banner";
import { Button, IconButton } from "./Button";
import { Chip, ChipGroup } from "./Chip";
import { Icon, type IconName } from "./Icon";
import { ListGroup, Row } from "./List";
import { Money } from "./Money";
import { Screen } from "./Screen";
import { Sheet } from "./Sheet";
import { Skeleton } from "./Skeleton";
import { Sparkline } from "./Sparkline";
import { Stamp } from "./Stamp";
import { EmptyState, ErrorLine } from "./States";
import { Switch } from "./Switch";
import { TabBar } from "./TabBar";
import { defineTexts } from "../i18n";
import showcasePt from "./showcase/texts.pt-BR";

const s = defineTexts(showcasePt, () => import("./showcase/texts.en-US"));

const ICONS: IconName[] = [
  "store",
  "bell",
  "account",
  "pause",
  "play",
  "alert",
  "check",
  "close",
  "back",
  "forward",
  "down",
  "clock",
  "offline",
  "menu",
  "chart",
  "bolt",
  "order",
  "retry",
];

const HOURS = [0, 0, 4200, 9800, 15600, 12400, 22100, 31800, 28400, 35600, 41200, 38900];

const box: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
  padding: "1rem 0",
  borderTop: "1px solid var(--ros-border)",
};
const rowWrap: CSSProperties = { display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" };
const heading: CSSProperties = {
  fontFamily: "var(--ros-font-display)",
  fontSize: "1.0625rem",
  fontWeight: 600,
};

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={box} data-vitrine-block="">
      <h2 style={heading}>{title}</h2>
      {children}
    </section>
  );
}

type Theme = "light" | "dark";

function readTheme(): Theme | null {
  try {
    const value = new URLSearchParams(window.location.search).get("tema");
    if (value === "escuro") return "dark";
    if (value === "claro") return "light";
  } catch {
    // sem URL: o tema do aparelho
  }
  return null;
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.uiVersion = "2";
  root.style.colorScheme = theme;
}

export default function Showcase() {
  const [theme, setTheme] = useState<Theme>(
    () => readTheme() ?? (document.documentElement.dataset.theme === "dark" ? "dark" : "light"),
  );
  useEffect(() => applyTheme(theme), [theme]);

  const [tab, setTab] = useState("agora");
  const [sheet, setSheet] = useState<null | "simple" | "tall" | "paged" | "field">(null);
  const [page, setPage] = useState<"stores" | "pause">("stores");
  const [channels, setChannels] = useState<string[]>(["online", "ifood"]);
  const [span, setSpan] = useState<string | null>("60");
  const [on, setOn] = useState(true);
  const [cents, setCents] = useState(486250);
  const [skeletonRun, setSkeletonRun] = useState(0);
  const [retrying, setRetrying] = useState(false);

  // Grava em 900 ms: a chave mostra o novo estado na hora (otimista).
  const slowSwitch = (next: boolean): Promise<void> =>
    new Promise((done) => {
      window.setTimeout(() => {
        setOn(next);
        done();
      }, 900);
    });

  const closeSheet = () => {
    setSheet(null);
    setPage("stores");
  };

  return (
    <div className="dn-app" data-vitrine="">
      <div className="dn-scroll" style={{ padding: "calc(var(--sat) + 1rem) max(1rem, var(--sar)) calc(var(--sab) + 2rem) max(1rem, var(--sal))" }}>
        <div style={{ maxWidth: "30rem", marginInline: "auto" }}>
          <h1 style={{ ...heading, fontSize: "1.5rem" }}>{s("title")}</h1>
          <p style={{ color: "var(--ros-text-soft)", margin: "0.25rem 0 0.75rem" }}>{s("intro")}</p>

          <ChipGroup
            label={s("theme")}
            mode="single"
            value={theme}
            onChange={(value) => setTheme(value === "dark" ? "dark" : "light")}
            options={[
              { value: "light", label: s("themeLight") },
              { value: "dark", label: s("themeDark") },
            ]}
          />

          <Block title={s("buttons")}>
            <Button full size="lg" onPress={() => undefined}>
              {s("pauseTwo")}
            </Button>
            <div style={rowWrap}>
              <Button variant="primary" icon="play">
                {s("reopen")}
              </Button>
              <Button variant="danger" icon="pause">
                {s("pauseAll")}
              </Button>
              <Button variant="soft">{s("seeStore")}</Button>
              <Button variant="ghost">{s("cancel")}</Button>
            </div>
            <div style={rowWrap}>
              <Button busy>{s("saving")}</Button>
              <Button variant="soft" icon="retry" busy>
                {s("saving")}
              </Button>
              <Button disabled>{s("reopen")}</Button>
            </div>
            <Button full variant="soft">
              {s("longButton")}
            </Button>
          </Block>

          <Block title={s("iconButtons")}>
            <div style={rowWrap}>
              <IconButton icon="bell" label={s("alerts")} variant="surface" badge={3} />
              <IconButton icon="bell" label={s("alerts")} variant="surface" badge={120} />
              <IconButton icon="account" label={s("account")} variant="surface" />
              <IconButton icon="close" label={s("cancel")} />
              <IconButton icon="retry" label={s("saving")} busy />
            </div>
          </Block>

          <Block title={s("tabs")}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                height: "18rem",
                overflow: "hidden",
                border: "1px solid var(--ros-border)",
                borderRadius: "var(--ros-radius-md)",
                background: "var(--ros-canvas)",
              }}
            >
              <Screen active={tab === "agora"} label={s("tabNow")}>
                {Array.from({ length: 12 }, (_, index) => (
                  <p key={index} style={{ padding: "0.75rem 0" }}>
                    {s("screenNow")}
                  </p>
                ))}
              </Screen>
              <Screen active={tab === "cardapio"} label={s("tabMenu")}>
                <EmptyState icon="menu" title={s("screenMenu")} />
              </Screen>
              <Screen active={tab === "numeros"} label={s("tabNumbers")}>
                <EmptyState icon="chart" title={s("screenNumbers")} />
              </Screen>
              <TabBar
                label={s("tabs")}
                value={tab}
                onChange={setTab}
                tabs={[
                  { key: "agora", label: s("tabNow"), icon: "bolt" },
                  { key: "cardapio", label: s("tabMenu"), icon: "menu" },
                  { key: "numeros", label: s("tabNumbers"), icon: "chart", badge: 2 },
                ]}
              />
            </div>
          </Block>

          <Block title={s("sheets")}>
            <div style={rowWrap}>
              <Button variant="soft" onPress={() => setSheet("simple")}>
                {s("openSimple")}
              </Button>
              <Button variant="soft" onPress={() => setSheet("tall")}>
                {s("openTall")}
              </Button>
              <Button variant="soft" onPress={() => setSheet("paged")}>
                {s("openPaged")}
              </Button>
              <Button variant="soft" onPress={() => setSheet("field")}>
                {s("openField")}
              </Button>
            </div>
          </Block>

          <Block title={s("banners")}>
            <Banner tone="ok">{s("bannerOk")}</Banner>
            <Banner tone="alert" onPress={() => setSheet("tall")}>
              {s("bannerAlert")}
            </Banner>
            <Banner tone="warn" onPress={() => setSheet("tall")} action={{ label: s("reopen"), onPress: () => undefined }}>
              {s("bannerWarn")}
            </Banner>
            <Banner tone="info">{s("bannerInfo")}</Banner>
            <Banner tone="warn" action={{ label: s("reopen"), onPress: () => undefined, busy: true }}>
              {s("bannerLong")}
            </Banner>
          </Block>

          <Block title={s("list")}>
            <ListGroup title={s("storeName")}>
              <Row leading={<Icon name="store" />} title={s("online")} detail={s("open")} onPress={() => undefined} chevron />
              <Row
                leading={<Icon name="pause" />}
                title={s("ifood")}
                detail={s("pausedUntil")}
                tone="warn"
                onPress={() => undefined}
                chevron
              />
              <Row leading={<Icon name="alert" />} title={s("ninetynine")} detail={s("closedAgo")} tone="alert" />
              <Row title={s("sellPizza")} trailing={<Switch checked={on} label={s("sellPizza")} onChange={slowSwitch} />} />
              <Row title={s("sellCoke")} trailing={<Money cents={1490} size="sm" />} />
            </ListGroup>
          </Block>

          <Block title={s("chips")}>
            <ChipGroup
              label={s("channels")}
              mode="multiple"
              value={channels}
              onChange={setChannels}
              options={[
                { value: "online", label: s("online") },
                { value: "ifood", label: s("ifood"), detail: s("storeName") },
                { value: "ninetynine", label: s("ninetynine"), disabled: true },
              ]}
            />
            <ChipGroup
              label={s("howLong")}
              mode="single"
              value={span}
              onChange={setSpan}
              options={[
                { value: "30", label: s("min30") },
                { value: "60", label: s("hour1") },
                { value: "120", label: s("hour2") },
                { value: "close", label: s("untilClose") },
              ]}
            />
            <div style={rowWrap}>
              <Chip selected={false} onPress={() => undefined}>
                {s("min30")}
              </Chip>
              <Chip selected onPress={() => undefined}>
                {s("untilClose")}
              </Chip>
            </div>
          </Block>

          <Block title={s("switches")}>
            <div style={rowWrap}>
              <Switch checked label={s("online")} onChange={() => undefined} />
              <Switch checked={false} label={s("online")} onChange={() => undefined} />
              <Switch checked busy label={s("online")} onChange={() => undefined} />
              <Switch checked={false} disabled label={s("online")} onChange={() => undefined} />
            </div>
          </Block>

          <Block title={s("stamps")}>
            <Stamp at="2026-11-23T23:14:00.000Z" />
            <Stamp updating />
            <Stamp at="2026-11-23T23:14:00.000Z" tone="warn" />
          </Block>

          <Block title={s("skeletons")}>
            <div key={skeletonRun} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <Skeleton width="9rem" height="2.75rem" />
              <Skeleton lines={3} height="3.5rem" />
              <Skeleton width="3rem" height="3rem" shape="circle" />
            </div>
            <Button variant="soft" onPress={() => setSkeletonRun((run) => run + 1)}>
              {s("restartSkeleton")}
            </Button>
          </Block>

          <Block title={s("empty")}>
            <EmptyState title={s("emptyTitle")} detail={s("emptyDetail")} />
            <ErrorLine
              message={s("errorText")}
              busy={retrying}
              onRetry={() => {
                setRetrying(true);
                window.setTimeout(() => setRetrying(false), 1200);
              }}
            />
            <ErrorLine inline message={s("errorText")} onRetry={() => undefined} />
          </Block>

          <Block title={s("money")}>
            <Money cents={cents} size="hero" />
            <div style={rowWrap}>
              <Money cents={cents} size="lg" />
              <Money cents={cents} size="md" />
              <Money cents={cents} size="sm" tone="muted" />
            </div>
            <Button variant="soft" onPress={() => setCents((value) => value + 3790)}>
              {s("changeValue")}
            </Button>
          </Block>

          <Block title={s("sparkline")}>
            <Sparkline values={HOURS} label={s("sparkLabel")} />
            <Sparkline values={[]} label={s("sparkEmpty")} />
            <Sparkline values={[18000]} label={s("sparkLabel")} height={2} tone="muted" />
          </Block>

          <Block title={s("icons")}>
            <div style={rowWrap}>
              {ICONS.map((name) => (
                <span key={name} title={name} style={{ display: "grid", placeItems: "center", width: "3rem", height: "3rem" }}>
                  <Icon name={name} />
                </span>
              ))}
            </div>
          </Block>
        </div>
      </div>

      <Sheet open={sheet === "simple"} onClose={closeSheet} title={s("openSimple")}>
        <p>{s("sheetSimpleText")}</p>
        <Button full onPress={closeSheet}>
          {s("cancel")}
        </Button>
      </Sheet>

      <Sheet open={sheet === "tall"} onClose={closeSheet} title={s("sheetStores")} lead={s("sheetStoresLead")} tall>
        {Array.from({ length: 6 }, (_, index) => (
          <ListGroup key={index} title={`${s("storeName")} ${index + 1}`}>
            <Row leading={<Icon name="store" />} title={s("online")} detail={s("open")} />
            <Row leading={<Icon name="pause" />} title={s("ifood")} detail={s("pausedUntil")} tone="warn" />
            <Row leading={<Icon name="alert" />} title={s("ninetynine")} detail={s("closedAgo")} tone="alert" />
          </ListGroup>
        ))}
      </Sheet>

      <Sheet
        open={sheet === "paged"}
        onClose={closeSheet}
        title={page === "stores" ? s("sheetStores") : s("sheetPause")}
        lead={page === "stores" ? s("sheetStoresLead") : s("sheetPauseLead")}
        back={page === "pause" ? () => setPage("stores") : undefined}
        pageKey={page}
        depth={page === "pause" ? 1 : 0}
        footer={
          page === "pause" ? (
            <Button full size="lg" onPress={closeSheet}>
              {s("pauseTwo")}
            </Button>
          ) : undefined
        }
      >
        {page === "stores" ? (
          <>
            <Button full variant="soft" icon="pause" onPress={() => setPage("pause")}>
              {s("nextPage")}
            </Button>
            <ListGroup title={s("storeName")}>
              <Row leading={<Icon name="store" />} title={s("online")} detail={s("open")} />
              <Row leading={<Icon name="pause" />} title={s("ifood")} detail={s("pausedUntil")} tone="warn" />
            </ListGroup>
          </>
        ) : (
          <>
            <ChipGroup
              label={s("channels")}
              mode="multiple"
              value={channels}
              onChange={setChannels}
              options={[
                { value: "online", label: s("online") },
                { value: "ifood", label: s("ifood") },
              ]}
            />
            <ChipGroup
              label={s("howLong")}
              mode="single"
              value={span}
              onChange={setSpan}
              options={[
                { value: "30", label: s("min30") },
                { value: "60", label: s("hour1") },
                { value: "120", label: s("hour2") },
                { value: "close", label: s("untilClose") },
              ]}
            />
            <p style={{ color: "var(--ros-text-soft)", fontSize: "0.875rem" }}>{s("sheetKeeps")}</p>
          </>
        )}
      </Sheet>

      <Sheet open={sheet === "field"} onClose={closeSheet} title={s("sheetNote")} lead={s("sheetNoteLead")}>
        {Array.from({ length: 4 }, (_, index) => (
          <p key={index}>{s("sheetSimpleText")}</p>
        ))}
        <label style={{ display: "flex", flexDirection: "column", gap: "0.375rem", fontWeight: 600 }}>
          {s("sheetFieldLabel")}
          <textarea
            rows={3}
            style={{
              padding: "0.75rem",
              border: "1px solid var(--ros-border-strong)",
              borderRadius: "0.875rem",
              background: "var(--ros-surface)",
              color: "var(--ros-text)",
            }}
          />
        </label>
      </Sheet>
    </div>
  );
}
