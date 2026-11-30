; electron-builder automatically includes build/installer.nsh.
!ifndef BUILD_UNINSTALLER
!macro customHeader
  LangString bookshelfPublisher 1033 "Publisher: ${COMPANY_NAME}"
  LangString bookshelfPublisher 2052 "发布者：${COMPANY_NAME}"
  LangString bookshelfPublisher 1028 "發行者：${COMPANY_NAME}"
  BrandingText "$(bookshelfPublisher)"
!macroend
!endif

!ifdef BUILD_UNINSTALLER
!include nsDialogs.nsh
Var bookshelfCleanupControl
Var bookshelfCleanupSelected

LangString bookshelfCleanupTitle 1033 "Bookshelf data"
LangString bookshelfCleanupTitle 2052 "书架用户资料"
LangString bookshelfCleanupTitle 1028 "書架使用者資料"
LangString bookshelfCleanupOption 1033 "Also delete user settings, imported spines and theme packs."
LangString bookshelfCleanupOption 2052 "同时删除用户设置，已导入书脊和主题包。"
LangString bookshelfCleanupOption 1028 "同時刪除使用者設定、已匯入的書脊和主題包。"
LangString bookshelfCleanupScope 1033 "This includes this account's shelf layouts, reading progress, bookmarks and excerpts. Original books and images are kept."
LangString bookshelfCleanupScope 2052 "清理范围包括本账户的书架布局、阅读进度、书签和摘抄。电子书和图片原文件将保留。"
LangString bookshelfCleanupScope 1028 "清理範圍包括本帳戶的書架配置、閱讀進度、書籤和摘錄。電子書和圖片原檔將保留。"
LangString bookshelfCleanupError 1033 "Bookshelf could not finish clearing this account's data. Close files in use and retry uninstalling."
LangString bookshelfCleanupError 2052 "书架未能完成用户资料清理。请关闭占用文件的程序后重试卸载。"
LangString bookshelfCleanupError 1028 "書架未能完成使用者資料清理。請關閉佔用檔案的程式後重試解除安裝。"

!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.bookshelfCleanupPage un.bookshelfCleanupLeave

Function un.bookshelfCleanupPage
  ${If} ${isUpdated}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(bookshelfCleanupTitle)" ""
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error 0 +2
  Abort
  ${NSD_CreateCheckbox} 0 8u 100% 23u "$(bookshelfCleanupOption)"
  Pop $bookshelfCleanupControl
  ${If} $bookshelfCleanupSelected == ${BST_CHECKED}
    ${NSD_Check} $bookshelfCleanupControl
  ${EndIf}
  ${NSD_CreateLabel} 0 40u 100% 36u "$(bookshelfCleanupScope)"
  Pop $0
  nsDialogs::Show
FunctionEnd

Function un.bookshelfCleanupLeave
  ${NSD_GetState} $bookshelfCleanupControl $bookshelfCleanupSelected
FunctionEnd
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
  ${AndIfNot} ${Silent}
  ${AndIf} $bookshelfCleanupSelected == ${BST_CHECKED}
    InitPluginsDir
    File /oname=$PLUGINSDIR\bookshelf-cleanup.ps1 "${BUILD_RESOURCES_DIR}\bookshelf-cleanup.ps1"
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\bookshelf-cleanup.ps1"'
    Pop $0
    Pop $1
    ${If} $0 != 0
      DetailPrint "$1"
      MessageBox MB_ICONSTOP|MB_OK "$(bookshelfCleanupError)"
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
!macroend
!endif
