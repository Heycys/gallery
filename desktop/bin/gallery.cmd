@echo off
"%~dp0..\node\node.exe" "%~dp0..\gallery\bin\gallery.mjs" %*
exit /b %errorlevel%
