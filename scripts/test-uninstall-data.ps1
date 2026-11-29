# Direct invocation tests the cleaner; installer QA also uses the same fixtures.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../build/bookshelf-cleanup.ps1')

function New-UninstallFixture([string] $work) {
    $roaming = Join-Path $work 'Roaming'
    $profilePath = Join-Path $roaming 'bookshelf-lite'
    if ([IO.Directory]::Exists($profilePath)) { throw 'Use a fresh test profile' }
    $themeId = 'theme-01234567-89ab-cdef-0123-456789abcdef'
    $digest = 'a' * 64
    $spine = 'book-' + ('a' * 32)
    $job = '0000000000000001-01234567-89ab-cdef-0123-456789abcdef.ready'
    $owned = @('bookshelf-folders.json','bookshelf-settings.json','bookshelf-shelf.json','bookspine-store.json',
        'bookshelf-layers/layer-test.json','.bookshelf-transaction/manifest.json','.bookshelf-transaction/0.before',
        "spine/$spine-vol1.png",'spine/earlier-cover.jpg',"spine-inbox/jobs/$job/image.png","spine-inbox/jobs/$job/task.json",
        'themes/preferences.json',"themes/$themeId/theme.json","themes/$themeId/$digest.png",
        "themes/.applied/$themeId.json","themes/.recovery/applied-$themeId.json","themes/$themeId/.cache/cross-v2-uhd/$digest.png.bin",
        'reader/feature.json','reader/settings.json',"reader/annotations/$digest.json",'reader/excerpts/test.md',
        'reader/excerpts/test/20261118-120000-01234567.jpg')
    $originalBook = Join-Path $work 'Originals/Original.epub'
    $originalImage = Join-Path $work 'Originals/Original.png'
    $insideImage = Join-Path $profilePath "spine/$spine.png"
    $untouched = @($originalBook,$originalImage,(Join-Path $work 'Originals/pack.zip'),$insideImage,
        (Join-Path $profilePath 'spine/my-photo.jpg'),(Join-Path $profilePath 'private.bspine'),
        (Join-Path $profilePath 'reader/notes.pdf'),(Join-Path $roaming 'bookshelf-other/bookshelf-settings.json'))
    foreach ($file in @($owned | ForEach-Object { Join-Path $profilePath $_ }) + $untouched) {
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
        [IO.File]::WriteAllText($file,[Guid]::NewGuid().ToString())
    }
    $shelf = @{spines=@(@{id=$originalBook;path=$originalBook;spineImageFile='earlier-cover.jpg'})}
    [IO.File]::WriteAllText((Join-Path $profilePath 'bookshelf-shelf.json'),($shelf | ConvertTo-Json -Depth 5))
    [IO.File]::WriteAllText((Join-Path $profilePath 'bookspine-store.json'),(@{library=@($originalImage,$insideImage)} | ConvertTo-Json))
    $linkedTarget = Join-Path $work 'Originals/linked'
    [void][IO.Directory]::CreateDirectory($linkedTarget)
    $sentinel = Join-Path $linkedTarget 'theme.json'
    [IO.File]::WriteAllText($sentinel,'linked directory sentinel')
    $null = New-Item -ItemType Junction -Path (Join-Path $profilePath 'themes/theme-99999999-9999-9999-9999-999999999999') -Target $linkedTarget
    $protected = @{}
    foreach ($file in $untouched + $sentinel) { $protected[$file] = (Get-FileHash -LiteralPath $file).Hash }
    $managed = @{}
    foreach ($name in $owned) { $file = Join-Path $profilePath $name; $managed[$file] = (Get-FileHash -LiteralPath $file).Hash }
    return @{roaming=$roaming; managed=$managed; protected=$protected}
}

function Test-UninstallFixture($fixture,[bool] $cleared) {
    foreach ($file in $fixture.protected.Keys) {
        if ((Get-FileHash -LiteralPath $file).Hash -ne $fixture.protected[$file]) { throw "Original changed: $file" }
    }
    foreach ($file in $fixture.managed.Keys) {
        if ($cleared) {
            if ([IO.File]::Exists($file)) { throw "Data still present: $file" }
        } elseif ((Get-FileHash -LiteralPath $file).Hash -ne $fixture.managed[$file]) { throw "Data changed: $file" }
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    $work = Join-Path ([IO.Path]::GetTempPath()) ('bfu-' + [Guid]::NewGuid().ToString('N').Substring(0,12))
    try {
        $fixture = New-UninstallFixture $work
        Test-UninstallFixture $fixture $false
        Clear-BookshelfData $fixture.roaming
        Test-UninstallFixture $fixture $true
        Clear-BookshelfData $fixture.roaming
        Test-UninstallFixture $fixture $true
        "PASS: $($fixture.managed.Count) managed files cleared, $($fixture.protected.Count) original/sentinel files preserved, repeat cleanup passed."
    } finally {
        # Unlink the test junction before removing the unique temporary tree.
        $junction = Join-Path $work 'Roaming/bookshelf-lite/themes/theme-99999999-9999-9999-9999-999999999999'
        if ([IO.Directory]::Exists($junction)) { [IO.Directory]::Delete($junction) }
        if ([IO.Path]::GetDirectoryName($work) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
            [IO.Path]::GetFileName($work) -match '^bfu-[a-f0-9]{12}$' -and [IO.Directory]::Exists($work)) {
            Remove-Item -LiteralPath $work -Recurse -Force
        }
    }
}
