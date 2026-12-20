; Tampilan installer Sonarix: jendela gelap dengan gambar di kiri dan isi halaman di kanan.
; Di-include oleh template.nsi. Semua ukuran ditulis untuk 96 DPI lalu diskalakan.

!define UI_BG 0C0B1D
!define UI_FIELD 1A1833
!define UI_TEXT ECECF6
!define UI_MUTED A9A6C4
!define UI_ART "${TAURIDIR}\installer"

Var UiDpi
Var UiX
Var UiY
Var UiW
Var UiH
Var UiTmp
Var UiArt
Var UiHead
Var UiSub
Var UiFont
Var UiFontHead
Var UiPage
Var UiDirEdit
Var UiCheck
Var UiCheckLabel
Var UiNextText
Var UiPrimary
Var DesktopShortcut
Var LaunchAfter

!macro UiRect x y w h
  IntOp $UiX ${x} * $UiDpi
  IntOp $UiX $UiX / 96
  IntOp $UiY ${y} * $UiDpi
  IntOp $UiY $UiY / 96
  IntOp $UiW ${w} * $UiDpi
  IntOp $UiW $UiW / 96
  IntOp $UiH ${h} * $UiDpi
  IntOp $UiH $UiH / 96
!macroend

!macro UiMove hwnd x y w h
  !insertmacro UiRect ${x} ${y} ${w} ${h}
  System::Call 'user32::SetWindowPos(p ${hwnd}, p 0, i $UiX, i $UiY, i $UiW, i $UiH, i 0x14)'
!macroend

; Kontrol gelap bawaan Windows 10+; di versi lama panggilan ini tidak berpengaruh
!macro UiDark hwnd theme
  System::Call 'uxtheme::#133(p ${hwnd}, i 1)'
  System::Call 'uxtheme::SetWindowTheme(p ${hwnd}, w "${theme}", p 0)'
!macroend

!macro UiStatic out style
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i ${style}, i $UiX, i $UiY, i $UiW, i $UiH, p $HWNDPARENT, p 0, p 0, p 0) p .s'
  Pop ${out}
!macroend

!macro UiText head sub
  SendMessage $UiHead ${WM_SETTEXT} 0 "STR:${head}"
  SendMessage $UiSub ${WM_SETTEXT} 0 "STR:${sub}"
!macroend

; Tombol utama: tombol asli Windows (fokus, Enter, dan pembaca layar tetap jalan) yang
; ditutup label ungu. Klik menembus label karena STATIC tanpa SS_NOTIFY tidak menangkap mouse.
!macro UiNext text
  GetDlgItem $UiTmp $HWNDPARENT 1
  SendMessage $UiTmp ${WM_SETTEXT} 0 "STR:${text}"
  ShowWindow $UiTmp 5
  SendMessage $UiPrimary ${WM_SETTEXT} 0 "STR:${text}"
  ShowWindow $UiPrimary 5
  System::Call 'user32::SetWindowPos(p $UiPrimary, p 0, i 0, i 0, i 0, i 0, i 0x13)'
!macroend

!macro UiHideButtons
  !insertmacro UiHide 1
  !insertmacro UiHide 2
  ShowWindow $UiPrimary 0
!macroend

; Kotak centang + label terpisah: teks checkbox bertema gelap tetap hitam di Windows
!macro UiCheckbox y text checked handler
  !insertmacro UiRect 0 ${y} 16 18
  ${NSD_CreateCheckbox} $UiX $UiY $UiW $UiH "${text}"
  Pop $UiCheck
  SetCtlColors $UiCheck ${UI_TEXT} ${UI_BG}
  !insertmacro UiDark $UiCheck "DarkMode_Explorer"
  ${If} ${checked} = 1
    ${NSD_Check} $UiCheck
  ${EndIf}
  !insertmacro UiRect 24 ${y} 352 18
  ${NSD_CreateLabel} $UiX $UiY $UiW $UiH "${text}"
  Pop $UiCheckLabel
  SetCtlColors $UiCheckLabel ${UI_TEXT} ${UI_BG}
  SendMessage $UiCheckLabel ${WM_SETFONT} $UiFont 1
  ${NSD_OnClick} $UiCheckLabel ${handler}
!macroend

!macro UiPageBegin
  nsDialogs::Create 1018
  Pop $UiPage
  SetCtlColors $UiPage ${UI_TEXT} ${UI_BG}
!macroend

!macro UiFunctions un
Function ${un}UiInit
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .s'
  Pop $UiDpi
  ${If} $UiDpi < 96
  ${OrIf} $UiDpi == "error"
    StrCpy $UiDpi 96
  ${EndIf}

  System::Call 'uxtheme::#135(i 2)'
  System::Call 'uxtheme::#133(p $HWNDPARENT, i 1)'
  ; Bilah judul gelap: 20 di Windows 10 2004+, 19 di versi sebelumnya
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 19, *i 1, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  SetCtlColors $HWNDPARENT ${UI_TEXT} ${UI_BG}

  CreateFont $UiFont "Segoe UI" 9 400
  CreateFont $UiFontHead "Segoe UI Semibold" 18 600

  ; Sembunyikan header, garis, dan teks merek bawaan NSIS
  !insertmacro UiHide 1028
  !insertmacro UiHide 1034
  !insertmacro UiHide 1035
  !insertmacro UiHide 1036
  !insertmacro UiHide 1037
  !insertmacro UiHide 1038
  !insertmacro UiHide 1039
  !insertmacro UiHide 1045
  !insertmacro UiHide 1046
  !insertmacro UiHide 1256
  GetDlgItem $UiTmp $HWNDPARENT 3 ; tombol Mundur dimunculkan lagi oleh NSIS, jadi digeser ke luar
  !insertmacro UiMove $UiTmp -400 -400 10 10

  ; Ubah ukuran area klien jadi 680x420, di tengah area kerja layar
  !insertmacro UiRect 0 0 680 420
  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i .r0'
  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20) i .r1'
  System::Call '*(i 0, i 0, i $UiW, i $UiH) p .r2'
  System::Call 'user32::AdjustWindowRectExForDpi(p r2, i r0, i 0, i r1, i $UiDpi)'
  System::Call '*$2(i .r3, i .r4, i .r5, i .r6)'
  IntOp $5 $5 - $3
  IntOp $6 $6 - $4
  System::Call 'user32::SystemParametersInfoW(i 48, i 0, p r2, i 0)'
  System::Call '*$2(i .r3, i .r4, i .r7, i .r8)'
  System::Free $2
  IntOp $3 $3 + $7
  IntOp $3 $3 - $5
  IntOp $3 $3 / 2
  IntOp $4 $4 + $8
  IntOp $4 $4 - $6
  IntOp $4 $4 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i r5, i r6, i 0x14)'

  ; Gambar kiri, pakai berkas yang paling dekat dengan skala layar
  InitPluginsDir
  ${If} $UiDpi <= 108
    File "/oname=$PLUGINSDIR\side.bmp" "${UI_ART}\side-100.bmp"
  ${ElseIf} $UiDpi <= 132
    File "/oname=$PLUGINSDIR\side.bmp" "${UI_ART}\side-125.bmp"
  ${ElseIf} $UiDpi <= 168
    File "/oname=$PLUGINSDIR\side.bmp" "${UI_ART}\side-150.bmp"
  ${Else}
    File "/oname=$PLUGINSDIR\side.bmp" "${UI_ART}\side-200.bmp"
  ${EndIf}
  !insertmacro UiRect 0 0 240 420
  !insertmacro UiStatic $UiArt 0x5000000E
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\side.bmp", i 0, i $UiW, i $UiH, i 0x10) p .s'
  Pop $UiTmp
  SendMessage $UiArt 0x172 0 $UiTmp

  !insertmacro UiRect 272 32 380 36
  !insertmacro UiStatic $UiHead 0x50000080
  SendMessage $UiHead ${WM_SETFONT} $UiFontHead 1
  SetCtlColors $UiHead ${UI_TEXT} ${UI_BG}
  !insertmacro UiRect 273 76 375 66
  !insertmacro UiStatic $UiSub 0x50000080
  SendMessage $UiSub ${WM_SETFONT} $UiFont 1
  SetCtlColors $UiSub ${UI_MUTED} ${UI_BG}

  ; Area isi halaman dan tombol
  GetDlgItem $UiTmp $HWNDPARENT 1018
  !insertmacro UiMove $UiTmp 273 150 375 190
  GetDlgItem $UiTmp $HWNDPARENT 1
  !insertmacro UiMove $UiTmp 528 364 120 32
  !insertmacro UiDark $UiTmp "DarkMode_Explorer"
  SendMessage $UiTmp ${WM_SETFONT} $UiFont 1
  ${NSD_AddStyle} $UiTmp 0x04000000 ; WS_CLIPSIBLINGS, supaya tidak menimpa label
  !insertmacro UiRect 530 366 116 28
  !insertmacro UiStatic $UiPrimary 0x44000281
  SendMessage $UiPrimary ${WM_SETFONT} $UiFont 1
  SetCtlColors $UiPrimary FFFFFF 7C3AED
  GetDlgItem $UiTmp $HWNDPARENT 2
  !insertmacro UiMove $UiTmp 420 364 98 32
  !insertmacro UiDark $UiTmp "DarkMode_Explorer"
  SendMessage $UiTmp ${WM_SETFONT} $UiFont 1
FunctionEnd

; Halaman proses: bilah tipis dan satu baris status, log baru muncul kalau gagal
Function ${un}UiProgressShow
  FindWindow $UiPage "#32770" "" $HWNDPARENT
  SetCtlColors $UiPage ${UI_TEXT} ${UI_BG}
  !insertmacro UiMove $UiPage 273 150 375 190
  GetDlgItem $UiTmp $UiPage 1004
  System::Call 'uxtheme::SetWindowTheme(p $UiTmp, w " ", w " ")'
  ${NSD_RemoveExStyle} $UiTmp 0x20200
  ${NSD_RemoveStyle} $UiTmp 0x800000
  SendMessage $UiTmp 0x409 0 0x9948EC ; merah muda, urutan BGR
  SendMessage $UiTmp 0x2001 0 0x33181A
  !insertmacro UiMove $UiTmp 0 8 375 6
  GetDlgItem $UiTmp $UiPage 1006
  SetCtlColors $UiTmp ${UI_MUTED} ${UI_BG}
  SendMessage $UiTmp ${WM_SETFONT} $UiFont 1
  !insertmacro UiMove $UiTmp 0 26 375 18
  GetDlgItem $UiTmp $UiPage 1027
  ShowWindow $UiTmp 0
  GetDlgItem $UiTmp $UiPage 1016
  SetCtlColors $UiTmp ${UI_TEXT} ${UI_FIELD}
  !insertmacro UiMove $UiTmp 0 54 375 136
  ShowWindow $UiTmp 0
  !insertmacro UiHideButtons
  !if "${un}" == ""
    !insertmacro UiText "$(uiInstalling)" "$(uiInstallingSub)"
  !else
    !insertmacro UiText "$(uiRemoving)" ""
  !endif
FunctionEnd

Function ${un}UiToggleCheck
  Pop $UiTmp
  ${NSD_GetState} $UiCheck $UiTmp
  ${If} $UiTmp = 1
    ${NSD_Uncheck} $UiCheck
  ${Else}
    ${NSD_Check} $UiCheck
  ${EndIf}
FunctionEnd

Function ${un}UiShowLog
  !insertmacro UiText "$(uiFailed)" "$(uiFailedSub)"
  GetDlgItem $UiTmp $UiPage 1016
  ShowWindow $UiTmp 5
  GetDlgItem $UiTmp $HWNDPARENT 2
  ShowWindow $UiTmp 5
FunctionEnd
!macroend

!macro UiHide id
  GetDlgItem $UiTmp $HWNDPARENT ${id}
  ShowWindow $UiTmp 0
!macroend

!insertmacro UiFunctions ""
!insertmacro UiFunctions "un."

Function .onInstFailed
  Call UiShowLog
FunctionEnd
Function un.onUninstFailed
  Call un.UiShowLog
FunctionEnd

; ── Halaman 1: folder dan pintasan ──
; Memasang di atas versi lama tanpa uninstall dulu, sama seperti updater Tauri,
; supaya pustaka dan pengaturan pengguna tidak ikut terhapus.
Function UiMainPage
  ${If} $PassiveMode = 1
    Call PageReinstall
    Abort
  ${EndIf}

  StrCpy $ExistingVersion ""
  Call FindWixInstall
  ${If} $WixSearchResult != ""
    StrCpy $WixUninstallKey $WixSearchResult
    ReadRegStr $ExistingVersion HKLM "$WixUninstallKey" "DisplayVersion"
  ${Else}
    ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${EndIf}

  ${If} $ExistingVersion == ""
    !insertmacro UiText "$(uiInstallHead)" "$(uiInstallSub)"
    StrCpy $UiNextText "$(uiInstallBtn)"
  ${Else}
    nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
    Pop $VersionCompareResult
    ${If} $VersionCompareResult = 0
      !insertmacro UiText "$(uiRepairHead)" "$(uiRepairSub)"
      StrCpy $UiNextText "$(uiRepairBtn)"
    ${ElseIf} $VersionCompareResult = -1
      !insertmacro UiText "$(uiOlderHead)" "$(uiOlderSub)"
      StrCpy $UiNextText "$(uiInstallBtn)"
    ${Else}
      !insertmacro UiText "$(uiUpdateHead)" "$(uiUpdateSub)"
      StrCpy $UiNextText "$(uiUpdateBtn)"
    ${EndIf}
  ${EndIf}
  ${If} $DesktopShortcut == ""
    StrCpy $DesktopShortcut 1
    ${If} $ExistingVersion != ""
    ${AndIfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
      StrCpy $DesktopShortcut 0
    ${EndIf}
  ${EndIf}

  !insertmacro UiPageBegin
  !insertmacro UiRect 0 0 375 18
  ${NSD_CreateLabel} $UiX $UiY $UiW $UiH "$(uiFolder)"
  Pop $UiTmp
  SetCtlColors $UiTmp ${UI_TEXT} ${UI_BG}
  SendMessage $UiTmp ${WM_SETFONT} $UiFont 1

  !insertmacro UiRect 0 23 282 25
  ${NSD_CreateText} $UiX $UiY $UiW $UiH "$INSTDIR"
  Pop $UiDirEdit
  SetCtlColors $UiDirEdit ${UI_TEXT} ${UI_FIELD}
  !insertmacro UiDark $UiDirEdit "DarkMode_CFD"
  SendMessage $UiDirEdit ${WM_SETFONT} $UiFont 1
  SendMessage $UiDirEdit 0xD3 3 0x00060006

  !insertmacro UiRect 290 22 85 27
  ${NSD_CreateBrowseButton} $UiX $UiY $UiW $UiH "$(uiBrowse)"
  Pop $UiTmp
  !insertmacro UiDark $UiTmp "DarkMode_Explorer"
  SendMessage $UiTmp ${WM_SETFONT} $UiFont 1
  ${NSD_OnClick} $UiTmp UiBrowse

  !insertmacro UiCheckbox 70 "$(uiDesktop)" $DesktopShortcut UiToggleCheck
  !insertmacro UiNext "$UiNextText"
  nsDialogs::Show
FunctionEnd

Function UiBrowse
  Pop $UiTmp
  ${NSD_GetText} $UiDirEdit $UiTmp
  nsDialogs::SelectFolderDialog "$(uiFolder)" "$UiTmp"
  Pop $UiTmp
  ${If} $UiTmp != "error"
    ${GetFileName} "$UiTmp" $UiX
    ${If} $UiX != "${PRODUCTNAME}"
      StrCpy $UiX $UiTmp 1 -1
      ${If} $UiX == "\"
        StrCpy $UiTmp $UiTmp -1
      ${EndIf}
      StrCpy $UiTmp "$UiTmp\${PRODUCTNAME}"
    ${EndIf}
    ${NSD_SetText} $UiDirEdit $UiTmp
  ${EndIf}
FunctionEnd

Function UiMainLeave
  ${NSD_GetState} $UiCheck $DesktopShortcut
  ${NSD_GetText} $UiDirEdit $UiTmp
  ; Harus path lengkap ("X:\..." atau "\\server\...") dan bisa dibuat
  StrCpy $UiX $UiTmp 2 1
  StrCpy $UiY $UiTmp 2
  ${If} $UiX != ":\"
  ${AndIf} $UiY != "\\"
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uiBadFolder)"
    Abort
  ${EndIf}
  ClearErrors
  CreateDirectory "$UiTmp"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uiBadFolder)"
    Abort
  ${EndIf}
  StrCpy $INSTDIR $UiTmp
  ; Instalasi MSI lama tetap harus dicopot dulu
  ${If} $WixUninstallKey != ""
    Call PageLeaveReinstall
  ${EndIf}
FunctionEnd

; ── Halaman 3: selesai ──
Function UiFinishPage
  ${If} $PassiveMode = 1
    Abort
  ${EndIf}
  !insertmacro UiText "$(uiDoneHead)" "$(uiDoneSub)"
  !insertmacro UiPageBegin
  !insertmacro UiCheckbox 0 "$(uiLaunch)" 1 UiToggleCheck
  !insertmacro UiNext "$(uiDoneBtn)"
  GetDlgItem $UiTmp $HWNDPARENT 2
  ShowWindow $UiTmp 0
  nsDialogs::Show
FunctionEnd

Function UiFinishLeave
  ${NSD_GetState} $UiCheck $LaunchAfter
  ${If} $LaunchAfter = 1
    Call RunMainBinary
  ${EndIf}
FunctionEnd

; ── Uninstaller: konfirmasi ──
Function un.UiConfirmPage
  ${If} $PassiveMode = 1
    Abort
  ${EndIf}
  !insertmacro UiText "$(uiRemoveHead)" "$(uiRemoveSub)"
  !insertmacro UiPageBegin
  ; Mati dari awal supaya data tidak terhapus tanpa sengaja; /DELETEAPPDATA mencentangnya
  ${If} $DeleteAppDataCheckboxState != 1
    StrCpy $DeleteAppDataCheckboxState 0
  ${EndIf}
  !insertmacro UiCheckbox 0 "$(uiRemoveData)" $DeleteAppDataCheckboxState un.UiToggleCheck
  !insertmacro UiRect 24 24 350 70
  ${NSD_CreateLabel} $UiX $UiY $UiW $UiH "$(uiRemoveDataSub)"
  Pop $UiTmp
  SetCtlColors $UiTmp ${UI_MUTED} ${UI_BG}
  SendMessage $UiTmp ${WM_SETFONT} $UiFont 1
  !insertmacro UiNext "$(uiRemoveBtn)"
  nsDialogs::Show
FunctionEnd

Function un.UiConfirmLeave
  ${NSD_GetState} $UiCheck $DeleteAppDataCheckboxState
FunctionEnd
