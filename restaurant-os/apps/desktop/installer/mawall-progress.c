/*
 * MawallProgress: NSIS plugin that keeps the installer's progress bar moving forward only.
 *
 * NSIS drives the bar through several phases (preparing, copying the package out of the
 * installer, finishing) and Nsis7z restarts it from zero for the extraction. The raw
 * positions stay real; this plugin subclasses the bar, maps each phase onto its own slice
 * of the bar and never lets the visible position go down:
 *   phase 0 (until the first drop)  ->  0% .. 12%
 *   phase 1 (the extraction)        -> 12% .. 95%
 *   phase 2+ (finishing)            -> 95% .. 100%
 * A range set by anyone (NSIS or Nsis7z) is recorded and positions are normalized to it.
 *
 * Build: scripts/build-installer-plugin.sh (i686 MinGW, Unicode, no CRT dependency).
 * Script use: MawallProgress::Attach <bar hwnd>   /   SendMessage <bar> 0x0500 0 0 (full).
 */
#include <windows.h>
#include <commctrl.h>

#define MP_FULL 30000
#define MP_FINISH (WM_USER + 0x100)
#define MP_DROP 1500

typedef struct _stack_t { struct _stack_t *next; WCHAR text[1]; } stack_t;
enum NSPIM { NSPIM_UNLOAD, NSPIM_GUIUNLOAD };
typedef UINT_PTR (*NSISPLUGINCALLBACK)(enum NSPIM);
typedef struct {
  void *exec_flags;
  int (__stdcall *ExecuteCodeSegment)(int, HWND);
  void (__stdcall *validate_filename)(LPWSTR);
  int (__stdcall *RegisterPluginCallback)(HMODULE, NSISPLUGINCALLBACK);
} extra_parameters;

static HMODULE g_module;
static HWND g_bar;
static WNDPROC g_original;
static int g_phase;
static int g_last_raw = -1;
static int g_shown;
static int g_range = MP_FULL;

static int mp_map(int raw) {
  if (raw < 0) raw = 0;
  if (raw > MP_FULL) raw = MP_FULL;
  if (g_last_raw >= 0 && raw + MP_DROP < g_last_raw) g_phase++;
  g_last_raw = raw;
  int mapped;
  if (g_phase == 0) mapped = MulDiv(raw, 12, 100);
  else if (g_phase == 1) mapped = MulDiv(MP_FULL, 12, 100) + MulDiv(raw, 83, 100);
  else mapped = MulDiv(MP_FULL, 95, 100) + MulDiv(raw, 5, 100);
  if (mapped > MP_FULL) mapped = MP_FULL;
  if (mapped > g_shown) g_shown = mapped;
  return g_shown;
}

static LRESULT CALLBACK mp_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  switch (msg) {
    case PBM_SETRANGE:
      g_range = HIWORD(lp) > LOWORD(lp) ? HIWORD(lp) - LOWORD(lp) : MP_FULL;
      return 0;
    case PBM_SETRANGE32:
      g_range = (int)lp > (int)wp ? (int)lp - (int)wp : MP_FULL;
      return 0;
    case PBM_SETPOS:
      return CallWindowProcW(g_original, hwnd, PBM_SETPOS, (WPARAM)mp_map(MulDiv((int)wp, MP_FULL, g_range)), 0);
    case PBM_DELTAPOS: {
      int raw = (int)CallWindowProcW(g_original, hwnd, PBM_GETPOS, 0, 0);
      return CallWindowProcW(g_original, hwnd, PBM_SETPOS, (WPARAM)(g_shown > raw ? g_shown : raw), 0);
    }
    case MP_FINISH:
      g_shown = MP_FULL;
      return CallWindowProcW(g_original, hwnd, PBM_SETPOS, MP_FULL, 0);
    case WM_NCDESTROY: {
      WNDPROC original = g_original;
      SetWindowLongPtrW(hwnd, GWLP_WNDPROC, (LONG_PTR)original);
      g_bar = NULL;
      return CallWindowProcW(original, hwnd, msg, wp, lp);
    }
  }
  return CallWindowProcW(g_original, hwnd, msg, wp, lp);
}

static UINT_PTR mp_callback(enum NSPIM event) {
  if (event == NSPIM_UNLOAD && g_bar && IsWindow(g_bar)) {
    SetWindowLongPtrW(g_bar, GWLP_WNDPROC, (LONG_PTR)g_original);
    g_bar = NULL;
  }
  return 0;
}

static int mp_pop_int(stack_t **stacktop) {
  if (!stacktop || !*stacktop) return 0;
  stack_t *top = *stacktop;
  int value = 0;
  for (const WCHAR *c = top->text; *c >= L'0' && *c <= L'9'; c++) value = value * 10 + (*c - L'0');
  *stacktop = top->next;
  GlobalFree(top);
  return value;
}

__declspec(dllexport) void Attach(HWND parent, int size, WCHAR *vars, stack_t **stacktop, extra_parameters *extra) {
  (void)parent; (void)size; (void)vars;
  HWND bar = (HWND)(UINT_PTR)mp_pop_int(stacktop);
  if (!bar || !IsWindow(bar) || g_bar) return;
  if (extra && extra->RegisterPluginCallback) extra->RegisterPluginCallback(g_module, mp_callback);
  g_bar = bar;
  g_original = (WNDPROC)SetWindowLongPtrW(bar, GWLP_WNDPROC, (LONG_PTR)mp_proc);
}

BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, LPVOID reserved) {
  (void)reserved;
  if (reason == DLL_PROCESS_ATTACH) g_module = instance;
  return TRUE;
}
