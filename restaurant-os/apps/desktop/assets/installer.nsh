; MaWall installer window. electron-builder prepends this file to its installer.nsi
; (assets/ is the build resources folder), so the MUI defines and macros below shape
; the pages it declares. The assisted flow becomes one branded screen: no wizard pages,
; per-user install, real progress, then MaWall opens by itself.
;
; Grid (DIP, 480x340): mark 208,40 64x64 | headline 40,122 400x30 | detail 40,158 400x40
; | progress 80,222 320x4 | footer 40,302 400x18. Colors are the panel tokens precomputed
; onto the canvas (GDI has no alpha). The brand color appears only in the mark. The bar
; is monochrome (text color on the edge color): progress is neither a state nor the brand.
; High contrast keeps the stock Windows look: our palette never overrides it.

!include LogicLib.nsh
!include WinMessages.nsh
!include FileFunc.nsh
; electron-builder also registers this folder, but its lines may land after this file.
!addplugindir /x86-unicode "${BUILD_RESOURCES_DIR}/x86-unicode"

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
  Var mawallFillRef
  Var mawallProcessResult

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
      StrCpy $mawallFillRef 0x00181C20
    ${Else}
      StrCpy $mawallLight "0"
      StrCpy $mawallEdgeRef 0x003E3C3C
      StrCpy $mawallFillRef 0x00EBF1F5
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
    !insertmacro mawallPaint $mawallFooter AAA7A4 171719 55514C F3EFE7
    SendMessage $mawallFooter ${WM_SETFONT} $mawallSmallFont 1

    ; NSIS's own progress control, flat: theme and 3D edge removed, smooth, monochrome.
    ; NSIS feeds it through several phases and Nsis7z restarts it from zero for the
    ; extraction; MawallProgress (installer/mawall-progress.c) maps each real phase onto
    ; its own slice and never lets the bar go backwards.
    GetDlgItem $mawallProgress $0 1004
    System::Call 'uxtheme::SetWindowTheme(p $mawallProgress, w " ", w " ")'
    System::Call 'user32::SetWindowLong(p $mawallProgress, i -16, i 0x50000001)'
    System::Call 'user32::SetWindowLong(p $mawallProgress, i -20, i 0)'
    MawallProgress::Attach $mawallProgress
    SendMessage $mawallProgress 0x0409 0 $mawallFillRef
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

  ; A visible MaWall window: Electron class, title "MaWall" or "… — MaWall", not this installer.
  ; Sets $R6 to "1" when found. EnumWindows calls back into the script through System.
  Function mawallFindAppWindow
    StrCpy $R6 "0"
    System::Get "(i.r1, i) iss"
    Pop $R7
    System::Call "user32::EnumWindows(k R7, i 0) i.s"
    ${Do}
      Pop $R8
      ${If} $R8 != "callback1"
        ${Break}
      ${EndIf}
      StrCpy $R9 1
      ${If} $1 != $HWNDPARENT
        System::Call "user32::IsWindowVisible(i r1) i .r2"
        ${If} $2 <> 0
          System::Call "user32::GetClassNameW(i r1, w .r3, i 64) i"
          ${If} $3 == "Chrome_WidgetWin_1"
            System::Call "user32::GetWindowTextW(i r1, w .r3, i 256) i"
            StrCpy $4 $3 "" -6
            ${If} $4 == "MaWall"
              StrCpy $R6 "1"
              StrCpy $R9 0
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}
      Push $R9
      System::Call "$R7"
    ${Loop}
    System::Free $R7
  FunctionEnd

  ; Electron 44 needs Windows 10 or later.
  !macro customInit
    ${IfNot} ${AtLeastWin10}
      MessageBox MB_ICONSTOP "O MaWall precisa do Windows 10 ou 11 de 64 bits. Nada foi instalado." /SD IDOK
      SetErrorLevel 2
      Quit
    ${EndIf}
  !macroend

  ; First hook of the install section, before anything changes: free space, then MaWall open.
  ; A running MaWall is never killed: 0.1.0-beta.3 and later are asked to leave through
  ; their own "Sair do MaWall" path (prints in progress and unsaved changes are still asked
  ; about); older versions don't know the argument, so the person closes them from the tray.
  ; Retry and Cancel come from Windows ("Repetir" / "Cancelar" in pt-BR); nothing has changed yet.
  ; Result is independent of UI registers. Only the exact exit+stdout pair
  ; from our fixed read-only helper is trusted; host errors can also exit 1.
  Function mawallFindRunningProcess
    Push $R0
    Push $R4
    StrCpy $mawallProcessResult 2
    ; This include precedes common.nsh: use its exact filename formula with
    ; the build-time PRODUCT_FILENAME, already defined by electron-builder.
    nsExec::ExecToStack /TIMEOUT=10000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\mawall-process-check.ps1" -InstallDirectory "$INSTDIR\." -ExecutableName "${PRODUCT_FILENAME}.exe"'
    Pop $R0
    Pop $R4
    ${If} $R0 == 0
      ${If} $R4 == "MAWALL_PROCESS_LOOKUP_V1:PRESENT"
        StrCpy $mawallProcessResult 0
      ${EndIf}
    ${ElseIf} $R0 == 1
      ${If} $R4 == "MAWALL_PROCESS_LOOKUP_V1:ABSENT"
        StrCpy $mawallProcessResult 1
      ${EndIf}
    ${EndIf}
    Pop $R4
    Pop $R0
  FunctionEnd

  ; Runs only after certified process absence. A closed app may still have an uncertain
  ; durable attempt. The helper never changes the journal or sends anything to a device.
  Function mawallCheckDeviceState
    Push $R0
    Push $R4
    mawall_device_check:
    nsExec::ExecToStack /TIMEOUT=10000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\mawall-device-check.ps1" -DeviceFile "$APPDATA\MaWall\devices\devices-v1.json"'
    Pop $R0
    Pop $R4
    ${If} $R0 == 0
      ${If} $R4 == "MAWALL_DEVICE_LOOKUP_V1:CLEAR"
        Goto mawall_device_clear
      ${EndIf}
    ${EndIf}
    ${If} ${Silent}
      SetErrorLevel 2
      Quit
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "Abra o MaWall e confira as tentativas em Dispositivos.$\r$\nDepois feche o aplicativo e clique em Repetir. Nada foi alterado." IDRETRY mawall_device_retry
    Quit
    mawall_device_retry:
    Goto mawall_device_check
    mawall_device_clear:
    ; A process could have started during the device check; fail closed and retry externally.
    Call mawallFindRunningProcess
    ${If} $mawallProcessResult != 1
      SetErrorLevel 2
      Quit
    ${EndIf}
    Pop $R4
    Pop $R0
  FunctionEnd

  !macro customCheckAppRunning
    !ifdef APP_64_UNPACKED_SIZE
      ; Package in the temp folder, extracted copy and final copy: twice the app plus 150 MB.
      mawall_space_check:
      ${GetRoot} "$INSTDIR" $R0
      ${DriveSpace} "$R0\" "/D=F /S=M" $R1
      IntOp $R2 ${APP_64_UNPACKED_SIZE} / 512
      IntOp $R2 $R2 + 150
      ${If} $R1 < $R2
        ${If} ${Silent}
          SetErrorLevel 2
          Quit
        ${EndIf}
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Falta espaço no disco.$\r$\n$\r$\nO MaWall precisa de $R2 MB livres em $R0 e há $R1 MB. Libere espaço e clique em Repetir. Nada foi alterado." IDRETRY mawall_space_check
        Quit
      ${EndIf}
    !endif

    File "/oname=$PLUGINSDIR\mawall-process-check.ps1" "${BUILD_RESOURCES_DIR}\installer-process-check.ps1"
    File "/oname=$PLUGINSDIR\mawall-device-check.ps1" "${BUILD_RESOURCES_DIR}\installer-device-check.ps1"
    mawall_running_check:
    Call mawallFindRunningProcess
    ${If} $mawallProcessResult == 0
      ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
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
          Call mawallFindRunningProcess
          ${If} $mawallProcessResult != 0
          ${OrIf} $R3 >= 45
            ${Break}
          ${EndIf}
        ${Loop}
        ; A failed poll is not absence and cannot enter the updating UI.
        ${If} $mawallProcessResult != 0
          ${If} $mawallProcessResult != 1
            Goto mawall_lookup_error
          ${EndIf}
        ${EndIf}
        ; The dedicated result survives every display-text register write.
        ; If still running, keep the closing state and stop before replacing files.
        ${If} $mawallProcessResult == 0
          ${If} ${Silent}
            SetErrorLevel 2
            Quit
          ${EndIf}
          MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "O MaWall ainda está aberto.$\r$\n$\r$\nEle pode estar esperando uma resposta sua, como uma impressão em andamento. Confira a janela do MaWall e clique em Repetir. Nada foi alterado." IDRETRY mawall_running_check
          Quit
        ${EndIf}
        ${If} $mawallMode == "update"
          StrCpy $R0 "Atualizando o MaWall"
          StrCpy $R1 "Substituindo a versão $mawallPrevious"
        ${Else}
          StrCpy $R0 "Instalando o MaWall"
          StrCpy $R1 "Copiando os arquivos do aplicativo"
        ${EndIf}
        StrCpy $R2 ""
        Call mawallSetText
      ${Else}
        ${If} ${Silent}
          SetErrorLevel 2
          Quit
        ${EndIf}
        MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "Feche o MaWall para atualizar.$\r$\n$\r$\nClique com o botão direito no ícone do MaWall perto do relógio (se ele não aparecer, clique na setinha ^) e escolha Sair do MaWall. Depois clique em Repetir." IDRETRY mawall_running_check
        Quit
      ${EndIf}
    ${EndIf}
    ; This is the only continuation path: a complete, certified absence.
    ${If} $mawallProcessResult == 1
      Goto mawall_lookup_done
    ${EndIf}
    mawall_lookup_error:
    ${If} ${Silent}
      SetErrorLevel 2
      Quit
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "Não foi possível verificar se o MaWall está fechado.$\r$\nTente novamente. Nada foi alterado." IDRETRY mawall_running_check
    Quit
    mawall_lookup_done:
    Call mawallCheckDeviceState
  !macroend

  ; End of the install section: the bar goes full ("done" is only true once the MaWall
  ; window shows), MaWall opens, and the installer closes when that window is visible.
  !macro customInstall
    ${If} $mawallStyled == "1"
      SendMessage $mawallProgress 0x0500 0 0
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
        Call mawallFindAppWindow
        ${If} $R6 == "1"
          ${Break}
        ${EndIf}
        Sleep 250
        IntOp $R3 $R3 + 1
      ${LoopUntil} $R3 >= 80
      ${If} $R6 != "1"
        MessageBox MB_ICONINFORMATION "O MaWall foi instalado, mas ainda não abriu.$\r$\n$\r$\nProcure MaWall no menu Iniciar ou na área de trabalho."
      ${EndIf}
    ${EndIf}
  !macroend
!endif
