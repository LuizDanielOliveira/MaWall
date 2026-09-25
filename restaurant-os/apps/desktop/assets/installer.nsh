; MaWall installer window. electron-builder prepends this file to its installer.nsi
; (assets/ is the build resources folder), so the MUI defines and macros below shape
; the pages it declares. The assisted flow becomes one branded screen: no wizard pages,
; per-user install, real progress, then MaWall opens by itself.
;
; Grid (DIP, 480x340): mark 208,40 64x64 | headline 40,122 400x30 | detail 40,158 400x40
; | progress 80,222 320x4 | footer 40,302 400x18. Colors are the panel tokens precomputed
; onto the canvas (GDI has no alpha). The brand color appears only in the mark; the bar
; is blue while it works and green when it is done (state colors, never the brand).
; High contrast keeps the stock Windows look: our palette never overrides it.

!include LogicLib.nsh
!include WinMessages.nsh
; electron-builder also registers this folder, but its lines may land after this file.
!addplugindir /x86-unicode "${BUILD_RESOURCES_DIR}\x86-unicode"

ManifestDPIAware true
AutoCloseWindow true

!searchparse /noerrors "${VERSION}" "" MAWALL_VERSION_BASE "-" MAWALL_VERSION_PRERELEASE
!ifdef MAWALL_VERSION_PRERELEASE
  !define MAWALL_CHANNEL " · piloto"
!else
  !define MAWALL_CHANNEL ""
!endif
!define MAWALL_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}"
!define MAWALL_QUIT_ARGUMENT "--mawall-quit=installer"

; Per-user without asking: skips the "para quem" page in the installer and the uninstaller.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; No finish page: the window closes by itself once MaWall is open.
!macro customFinishPage
!macroend

!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT mawallGuiInit

  ; assistedInstaller.nsh inserts this right before MUI_PAGE_INSTFILES. A SHOW callback
  ; defined any earlier would be consumed by the install-mode page, which is skipped.
  !macro customPageAfterChangeDir
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW mawallInstFilesShow
  !macroend

  ; Defining customCheckAppRunning makes the template skip these two; its fallback needs them.
  !include "getProcessInfo.nsh"
  Var pid

  Var mawallStyled
  Var mawallScale
  Var mawallLight
  Var mawallWin11
  Var mawallMode
  Var mawallPrevious
  Var mawallHeadline
  Var mawallDetail
  Var mawallFooter
  Var mawallProgress
  Var mawallMarkSize
  Var mawallDisplayFont
  Var mawallTextFont
  Var mawallSmallFont
  Var mawallEdgeRef
  Var mawallInfoRef
  Var mawallSuccessRef

  ; OUT = VALUE DIP in pixels at the current scale.
  !macro mawallPx OUT VALUE
    IntOp ${OUT} ${VALUE} * $mawallScale
    IntOp ${OUT} ${OUT} / 100
  !macroend

  ; SetCtlColors takes literal colors only, so each theme's pair is spelled out.
  !macro mawallPaint HWND TEXT_DARK BG_DARK TEXT_LIGHT BG_LIGHT
    ${If} $mawallLight == "1"
      SetCtlColors ${HWND} ${TEXT_LIGHT} ${BG_LIGHT}
    ${Else}
      SetCtlColors ${HWND} ${TEXT_DARK} ${BG_DARK}
    ${EndIf}
  !macroend

  !macro mawallHide PARENT ID
    GetDlgItem $R9 ${PARENT} ${ID}
    ShowWindow $R9 ${SW_HIDE}
  !macroend

  ; STATIC child of PARENT at DIP x,y,w,h. STYLE adds SS_* bits to WS_CHILD|WS_VISIBLE.
  !macro mawallStatic OUT PARENT STYLE X Y W H
    !insertmacro mawallPx $R5 ${X}
    !insertmacro mawallPx $R6 ${Y}
    !insertmacro mawallPx $R7 ${W}
    !insertmacro mawallPx $R8 ${H}
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i ${STYLE}, i R5, i R6, i R7, i R8, p ${PARENT}, p 0, p 0, p 0) p .s'
    Pop ${OUT}
  !macroend

  ; Solid swatch stretched over x,y,w,h pixels (SS_BITMAP|SS_REALSIZECONTROL, clips siblings).
  !macro mawallSwatch PARENT FILE X Y W H
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5400004E, i ${X}, i ${Y}, i ${W}, i ${H}, p ${PARENT}, p 0, p 0, p 0) p .r8'
    System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\${FILE}", i 0, i 0, i 0, i 0x10) p .r9'
    SendMessage $8 0x0172 0 $9
    System::Call 'user32::SetWindowPos(p r8, p 0, i ${X}, i ${Y}, i ${W}, i ${H}, i 0x14)'
  !macroend

  !macro mawallMarkCase THEME SCALE SIZE
    File "/oname=$PLUGINSDIR\mawall-mark.bmp" "${BUILD_RESOURCES_DIR}\installer-mark-${THEME}-${SCALE}.bmp"
    StrCpy $mawallMarkSize ${SIZE}
  !macroend

  !macro mawallMarkTheme THEME
    ${If} $mawallScale >= 300
      !insertmacro mawallMarkCase ${THEME} 300 192
    ${ElseIf} $mawallScale >= 250
      !insertmacro mawallMarkCase ${THEME} 250 160
    ${ElseIf} $mawallScale >= 200
      !insertmacro mawallMarkCase ${THEME} 200 128
    ${ElseIf} $mawallScale >= 175
      !insertmacro mawallMarkCase ${THEME} 175 112
    ${ElseIf} $mawallScale >= 150
      !insertmacro mawallMarkCase ${THEME} 150 96
    ${ElseIf} $mawallScale >= 125
      !insertmacro mawallMarkCase ${THEME} 125 80
    ${Else}
      !insertmacro mawallMarkCase ${THEME} 100 64
    ${EndIf}
  !macroend

  Function mawallGuiInit
    StrCpy $mawallStyled "0"
    ; High contrast: keep every stock color and control.
    System::Call '*(i 12, i 0, p 0) p .r1'
    System::Call 'user32::SystemParametersInfo(i 0x42, i 12, p r1, i 0)'
    System::Call '*$1(i, i .r2, p)'
    System::Free $1
    IntOp $2 $2 & 1
    ${If} $2 = 1
      Return
    ${EndIf}
    StrCpy $mawallStyled "1"

    System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r0'
    ${If} $0 < 96
      StrCpy $0 96
    ${EndIf}
    IntOp $mawallScale $0 * 100
    IntOp $mawallScale $mawallScale / 96

    ClearErrors
    ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
    StrCpy $mawallWin11 "0"
    ${If} $0 >= 22000
      StrCpy $mawallWin11 "1"
    ${EndIf}

    ; Same source the app reads on its first run: the Windows app mode (light when unset).
    ClearErrors
    ReadRegDWORD $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
    ${If} ${Errors}
    ${OrIf} $0 != 0
      StrCpy $mawallLight "1"
      StrCpy $mawallEdgeRef 0x00BEC6CA
      StrCpy $mawallInfoRef 0x00935C31
      StrCpy $mawallSuccessRef 0x00557A24
    ${Else}
      StrCpy $mawallLight "0"
      StrCpy $mawallEdgeRef 0x003E3C3C
      StrCpy $mawallInfoRef 0x00D8A06E
      StrCpy $mawallSuccessRef 0x009AD355
    ${EndIf}

    ; New install, update or reinstall of the same version (the uninstall entry says which).
    ReadRegStr $mawallPrevious HKCU "${MAWALL_UNINSTALL_KEY}" "DisplayVersion"
    ${If} $mawallPrevious == ""
      StrCpy $mawallMode "new"
    ${ElseIf} $mawallPrevious == "${VERSION}"
      StrCpy $mawallMode "same"
    ${Else}
      StrCpy $mawallMode "update"
    ${EndIf}

    ; Borderless popup that keeps its taskbar button (minimize and close from there).
    !insertmacro mawallPx $1 480
    !insertmacro mawallPx $2 340
    System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -16, i 0x860A0000)'
    System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -20, i 0x00040000)'
    System::Call 'user32::GetClassLong(p $HWNDPARENT, i -26) i .r3'
    IntOp $3 $3 | 0x00020000
    System::Call 'user32::SetClassLong(p $HWNDPARENT, i -26, i r3)'
    System::Call '*(i, i, i, i) p .r3'
    System::Call 'user32::SystemParametersInfo(i 0x30, i 0, p r3, i 0)'
    System::Call '*$3(i .r4, i .r5, i .r6, i .r7)'
    System::Free $3
    IntOp $6 $6 - $4
    IntOp $6 $6 - $1
    IntOp $6 $6 / 2
    IntOp $6 $6 + $4
    IntOp $7 $7 - $5
    IntOp $7 $7 - $2
    IntOp $7 $7 / 2
    IntOp $7 $7 + $5
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r6, i r7, i r1, i r2, i 0x24)'
    ${If} $mawallWin11 == "1"
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4)'
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 34, *i $mawallEdgeRef, i 4)'
    ${EndIf}
    !insertmacro mawallPaint $HWNDPARENT "" 171719 "" F3EFE7

    !insertmacro mawallHide $HWNDPARENT 1
    !insertmacro mawallHide $HWNDPARENT 2
    !insertmacro mawallHide $HWNDPARENT 3
    !insertmacro mawallHide $HWNDPARENT 1028
    !insertmacro mawallHide $HWNDPARENT 1256
    !insertmacro mawallHide $HWNDPARENT 1034
    !insertmacro mawallHide $HWNDPARENT 1035
    !insertmacro mawallHide $HWNDPARENT 1036
    !insertmacro mawallHide $HWNDPARENT 1037
    !insertmacro mawallHide $HWNDPARENT 1038
    !insertmacro mawallHide $HWNDPARENT 1039
    !insertmacro mawallHide $HWNDPARENT 1045
    !insertmacro mawallHide $HWNDPARENT 1046

    InitPluginsDir
    ${If} $mawallLight == "1"
      !insertmacro mawallMarkTheme light
      File "/oname=$PLUGINSDIR\mawall-canvas.bmp" "${BUILD_RESOURCES_DIR}\installer-canvas-light.bmp"
      File "/oname=$PLUGINSDIR\mawall-edge.bmp" "${BUILD_RESOURCES_DIR}\installer-edge-light.bmp"
    ${Else}
      !insertmacro mawallMarkTheme dark
      File "/oname=$PLUGINSDIR\mawall-canvas.bmp" "${BUILD_RESOURCES_DIR}\installer-canvas-dark.bmp"
      File "/oname=$PLUGINSDIR\mawall-edge.bmp" "${BUILD_RESOURCES_DIR}\installer-edge-dark.bmp"
    ${EndIf}

    ; Headline in the panel's display face, loaded only for this process; Segoe UI otherwise.
    File "/oname=$PLUGINSDIR\mawall-display.ttf" "${BUILD_RESOURCES_DIR}\installer-space-grotesk-semibold.ttf"
    System::Call 'gdi32::AddFontResourceEx(t "$PLUGINSDIR\mawall-display.ttf", i 0x10, p 0) i .r0'
    ${If} $0 > 0
      CreateFont $mawallDisplayFont "Space Grotesk SemiBold" 15 400
    ${ElseIf} $mawallWin11 == "1"
      CreateFont $mawallDisplayFont "Segoe UI Variable Display" 15 600
    ${Else}
      CreateFont $mawallDisplayFont "Segoe UI Semibold" 15 400
    ${EndIf}
    ${If} $mawallWin11 == "1"
      CreateFont $mawallTextFont "Segoe UI Variable Text" 10 400
      CreateFont $mawallSmallFont "Segoe UI Variable Text" 9 400
    ${Else}
      CreateFont $mawallTextFont "Segoe UI" 10 400
      CreateFont $mawallSmallFont "Segoe UI" 9 400
    ${EndIf}
  FunctionEnd

  Function mawallSetText
    ; $R0 headline, $R1 detail, $R2 footer ("" keeps the current footer).
    ${If} $mawallStyled != "1"
      Return
    ${EndIf}
    SendMessage $mawallHeadline ${WM_SETTEXT} 0 "STR:$R0"
    SendMessage $mawallDetail ${WM_SETTEXT} 0 "STR:$R1"
    ${If} $R2 != ""
      SendMessage $mawallFooter ${WM_SETTEXT} 0 "STR:$R2"
    ${EndIf}
  FunctionEnd

  Function mawallInstFilesShow
    ${If} $mawallStyled != "1"
      Return
    ${EndIf}
    FindWindow $0 "#32770" "" $HWNDPARENT
    !insertmacro mawallPx $1 480
    !insertmacro mawallPx $2 340
    System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i 0, i r1, i r2, i 0x14)'
    !insertmacro mawallPaint $0 "" 171719 "" F3EFE7
    ; The page dialog keeps the system face color: a canvas swatch under every control
    ; paints the background (WS_CLIPSIBLINGS: it never draws over them).
    !insertmacro mawallSwatch $0 mawall-canvas.bmp 0 0 $1 $2
    System::Call 'user32::SetWindowPos(p r8, p 1, i 0, i 0, i 0, i 0, i 0x13)'
    !insertmacro mawallHide $0 1006
    !insertmacro mawallHide $0 1016
    !insertmacro mawallHide $0 1027

    ; Windows 10 has no DWM border color: draw the 1 px edge.
    ${If} $mawallWin11 != "1"
      IntOp $4 $2 - 1
      IntOp $5 $1 - 1
      !insertmacro mawallSwatch $0 mawall-edge.bmp 0 0 $1 1
      !insertmacro mawallSwatch $0 mawall-edge.bmp 0 $4 $1 1
      !insertmacro mawallSwatch $0 mawall-edge.bmp 0 0 1 $2
      !insertmacro mawallSwatch $0 mawall-edge.bmp $5 0 1 $2
    ${EndIf}

    ; Mark: the bitmap closest to (and not above) the scale, centered in the 64 DIP box.
    !insertmacro mawallPx $4 64
    IntOp $4 $4 - $mawallMarkSize
    IntOp $4 $4 / 2
    !insertmacro mawallPx $5 208
    IntOp $5 $5 + $4
    !insertmacro mawallPx $6 40
    IntOp $6 $6 + $4
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i r5, i r6, i $mawallMarkSize, i $mawallMarkSize, p r0, p 0, p 0, p 0) p .r3'
    System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\mawall-mark.bmp", i 0, i 0, i 0, i 0x10) p .r4'
    SendMessage $3 0x0172 0 $4

    !insertmacro mawallStatic $mawallHeadline $0 0x50000001 40 122 400 30
    !insertmacro mawallPaint $mawallHeadline F5F1EB 171719 201C18 F3EFE7
    SendMessage $mawallHeadline ${WM_SETFONT} $mawallDisplayFont 1
    !insertmacro mawallStatic $mawallDetail $0 0x50000001 40 158 400 40
    !insertmacro mawallPaint $mawallDetail C4C1BD 171719 55514C F3EFE7
    SendMessage $mawallDetail ${WM_SETFONT} $mawallTextFont 1
    !insertmacro mawallStatic $mawallFooter $0 0x50000001 40 302 400 18
    !insertmacro mawallPaint $mawallFooter AAA7A4 171719 706C67 F3EFE7
    SendMessage $mawallFooter ${WM_SETFONT} $mawallSmallFont 1

    ; NSIS's own progress control, flat: theme and 3D edge removed, smooth, state color.
    ; NSIS feeds it through several phases and Nsis7z restarts it from zero for the
    ; extraction; MawallProgress (installer/mawall-progress.c) maps each real phase onto
    ; its own slice and never lets the bar go backwards.
    GetDlgItem $mawallProgress $0 1004
    System::Call 'uxtheme::SetWindowTheme(p $mawallProgress, w " ", w " ")'
    System::Call 'user32::SetWindowLong(p $mawallProgress, i -16, i 0x50000001)'
    System::Call 'user32::SetWindowLong(p $mawallProgress, i -20, i 0)'
    MawallProgress::Attach $mawallProgress
    SendMessage $mawallProgress 0x0409 0 $mawallInfoRef
    SendMessage $mawallProgress 0x2001 0 $mawallEdgeRef
    !insertmacro mawallPx $4 80
    !insertmacro mawallPx $5 222
    !insertmacro mawallPx $6 320
    !insertmacro mawallPx $7 4
    System::Call 'user32::SetWindowPos(p $mawallProgress, p 0, i r4, i r5, i r6, i r7, i 0x34)'

    ${If} $mawallMode == "update"
      StrCpy $R0 "Atualizando o MaWall"
      StrCpy $R1 "Substituindo a versão $mawallPrevious"
      StrCpy $R2 "De $mawallPrevious para ${VERSION} · configurações mantidas"
    ${ElseIf} $mawallMode == "same"
      StrCpy $R0 "Reinstalando o MaWall"
      StrCpy $R1 "Copiando os arquivos do aplicativo"
      StrCpy $R2 "Versão ${VERSION}${MAWALL_CHANNEL}"
    ${Else}
      StrCpy $R0 "Instalando o MaWall"
      StrCpy $R1 "Copiando os arquivos do aplicativo"
      StrCpy $R2 "Versão ${VERSION}${MAWALL_CHANNEL}"
    ${EndIf}
    Call mawallSetText
  FunctionEnd

  ; MaWall open (tray included): ask it to leave through its own "Sair do MaWall" path,
  ; which still asks about prints in progress and unsaved changes. Versions before
  ; 0.1.0-beta.3 do not know the argument; they keep the template's native question.
  !macro customCheckAppRunning
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
    ${If} $R0 == 0
    ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${AndIf} $mawallPrevious != "0.1.0-beta.1"
    ${AndIf} $mawallPrevious != "0.1.0-beta.2"
      StrCpy $R0 "Fechando o MaWall"
      StrCpy $R1 "Se ele perguntar algo, responda na janela dele. A instalação continua sozinha."
      StrCpy $R2 ""
      Call mawallSetText
      System::Call 'user32::AllowSetForegroundWindow(i -1)'
      Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" ${MAWALL_QUIT_ARGUMENT}'
      StrCpy $R3 0
      ${Do}
        Sleep 1000
        IntOp $R3 $R3 + 1
        !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
        ${If} $R0 != 0
        ${OrIf} $R3 >= 45
          ${Break}
        ${EndIf}
      ${Loop}
      ${If} $mawallMode == "update"
        StrCpy $R0 "Atualizando o MaWall"
        StrCpy $R1 "Substituindo a versão $mawallPrevious"
      ${Else}
        StrCpy $R0 "Instalando o MaWall"
        StrCpy $R1 "Copiando os arquivos do aplicativo"
      ${EndIf}
      StrCpy $R2 ""
      Call mawallSetText
    ${EndIf}
    !insertmacro _CHECK_APP_RUNNING
  !macroend

  ; End of the install section: show the hand-off, open MaWall and close when its window is up.
  !macro customInstall
    ${If} $mawallStyled == "1"
      SendMessage $mawallProgress 0x0500 0 0
      SendMessage $mawallProgress 0x0409 0 $mawallSuccessRef
      StrCpy $R0 "Abrindo o MaWall…"
      ${If} $mawallMode == "update"
        StrCpy $R1 "Atualizado para a versão ${VERSION}"
      ${Else}
        StrCpy $R1 "Instalado na versão ${VERSION}"
      ${EndIf}
      StrCpy $R2 ""
      Call mawallSetText
    ${EndIf}
    ${IfNot} ${Silent}
      System::Call 'user32::AllowSetForegroundWindow(i -1)'
      ${StdUtils.ExecShellAsUser} $R5 "$launchLink" "open" ""
      Sleep 700
      StrCpy $R3 0
      ${Do}
        FindWindow $R6 "" "MaWall"
        ${If} $R6 != 0
          ${Break}
        ${EndIf}
        Sleep 250
        IntOp $R3 $R3 + 1
      ${LoopUntil} $R3 >= 40
    ${EndIf}
  !macroend
!endif
