# Used by the Windows uninstaller after an explicit selection. PowerShell 5.1 compatible.
function Clear-BookshelfData([string] $RoamingDirectory) {
    $ErrorActionPreference = 'Stop'
    if (-not $RoamingDirectory -or -not [IO.Path]::IsPathRooted($RoamingDirectory)) {
        throw 'Cannot locate the current user profile'
    }
    $profileRoot = [IO.Path]::GetFullPath((Join-Path $RoamingDirectory 'bookshelf-lite'))
    if (-not [IO.Directory]::Exists($profileRoot)) { return }
    for ($parent = [IO.DirectoryInfo]::new($profileRoot); $parent; $parent = $parent.Parent) {
        if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked profile path' }
    }

    # Only use index values for comparisons. Never visit or delete the paths stored in them.
    $originals = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $legacySpines = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($indexName in 'bookspine-store.json','bookshelf-shelf.json') {
        $index = [IO.FileInfo]::new((Join-Path $profileRoot $indexName))
        if (-not $index.Exists -or ($index.Attributes -band [IO.FileAttributes]::ReparsePoint)) { continue }
        $json = [IO.File]::ReadAllText($index.FullName) | ConvertFrom-Json
        foreach ($original in $json.library) {
            if ($original -is [string] -and [IO.Path]::IsPathRooted($original)) {
                [void]$originals.Add([IO.Path]::GetFullPath($original))
            }
        }
        foreach ($book in $json.spines) {
            foreach ($original in $book.path,$book.id) {
                if ($original -is [string] -and [IO.Path]::IsPathRooted($original)) {
                    [void]$originals.Add([IO.Path]::GetFullPath($original))
                }
            }
            foreach ($name in @($book.spineImageFile) + @($book.imageFileName) + @($book.volumes.items.imageFile)) {
                if ($name -is [string]) { [void]$legacySpines.Add($name) }
            }
        }
    }

    # An original can itself live in a managed folder and resemble an imported copy.
    # Keep only these relative exclusions across retries after the two indexes are gone.
    $prefix = $profileRoot + '\'
    $exclusions = [IO.FileInfo]::new((Join-Path $profileRoot '.bookshelf-preserved-originals.json'))
    $saved = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    if ($exclusions.Exists) {
        if ($exclusions.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked exclusions file' }
        foreach ($relative in ([IO.File]::ReadAllText($exclusions.FullName) | ConvertFrom-Json)) {
            if ([IO.Path]::IsPathRooted($relative)) { throw 'Unexpected exclusion path' }
            $absolute = [IO.Path]::GetFullPath((Join-Path $profileRoot $relative))
            if (-not $absolute.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid exclusion' }
            [void]$saved.Add($relative)
            [void]$originals.Add($absolute)
        }
    }
    $changed = $false
    foreach ($original in $originals) {
        if ($original.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -and $saved.Add($original.Substring($prefix.Length))) {
            $changed = $true
        }
    }
    if ($changed) {
        $temporary = $exclusions.FullName + '.' + [Guid]::NewGuid() + '.tmp'
        try {
            [IO.File]::WriteAllText($temporary,(ConvertTo-Json -InputObject @($saved)))
            if ($exclusions.Exists) { [IO.File]::Replace($temporary,$exclusions.FullName,[NullString]::Value) }
            else { [IO.File]::Move($temporary,$exclusions.FullName) }
        } finally { [IO.File]::Delete($temporary) }
    }
    $uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
    $theme = "theme-$uuid"
    $job = "(?:[0-9]{16}-$uuid\.(?:ready|failed)|\.pending-$uuid)"
    $directories = @(
        'bookshelf-layers', '\.bookshelf-transaction', 'spine', "spine-inbox(?:/jobs(?:/$job)?)?",
        "themes(?:/\.(?:applied|recovery)|/$theme(?:/\.cache(?:/cross-[\w-]+)?)?)?",
        'reader(?:/annotations|/excerpts(?:/[^/]+)?)?'
    ) -join '|'
    $files = @(
        'bookshelf-(?:settings|shelf|folders)\.json', 'bookspine-store\.json', 'bookshelf-layers/[^/]+\.json',
        '\.bookshelf-transaction/(?:manifest\.json|\d+\.(?:before|after))',
        'spine/book-[a-f0-9]{32}(?:-vol\d+)?\.(?:png|jpe?g|gif|webp)',
        "spine-inbox/jobs/$job/(?:task\.json|image\.(?:png|jpg|gif|webp))",
        'themes/preferences\.json', "themes/\.applied/$theme\.json",
        "themes/\.recovery/(?:$theme|applied-$theme|damaged-$uuid)\.json",
        "themes/$theme/(?:theme\.json|[a-f0-9]{64}\.(?:png|ttf|otf|woff2))",
        "themes/$theme/\.cache/cross-[\w-]+/[a-f0-9]{64}\.png\.bin",
        'reader/(?:settings|feature)\.json', 'reader/annotations/[a-f0-9]{64}\.json',
        'reader/excerpts/[^/]+\.md', 'reader/excerpts/[^/]+/\d{8}-\d{6}-[a-f0-9]{8}\.(?:png|jpg|webp|gif)'
    ) -join '|'
    function Clear-ManagedDirectory([string] $folder) {
        foreach ($entry in Get-ChildItem -LiteralPath $folder -Force) {
            if (-not $entry.FullName.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected profile entry' }
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            $relative = $entry.FullName.Substring($prefix.Length).Replace('\','/')
            if ($entry.PSIsContainer) {
                if ($relative -match "^(?:$directories)$") { Clear-ManagedDirectory $entry.FullName }
                continue
            }
            # Keep the source indexes until all other cleanup succeeds, including on a retry.
            if ($relative -in 'bookspine-store.json','bookshelf-shelf.json') { continue }
            $legacy = $relative -match '^spine/[^/]+\.(?:png|jpe?g|gif|webp)$' -and $legacySpines.Contains($entry.Name)
            if (($relative -match "^(?:$files)(?:\.$uuid\.tmp)?$" -or $legacy) -and -not $originals.Contains($entry.FullName)) {
                [IO.File]::Delete($entry.FullName)
            }
        }
        if (-not [IO.Directory]::GetFileSystemEntries($folder).Length) {
            [IO.Directory]::Delete($folder, $false)
        }
    }
    Clear-ManagedDirectory $profileRoot
    foreach ($name in 'bookshelf-shelf.json','bookspine-store.json') {
        $file = [IO.FileInfo]::new((Join-Path $profileRoot $name))
        if ($file.Exists -and -not ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $file.Delete() }
    }
    if ([IO.Directory]::Exists($profileRoot) -and -not [IO.Directory]::GetFileSystemEntries($profileRoot).Length) {
        [IO.Directory]::Delete($profileRoot, $false)
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    $ErrorActionPreference = 'Stop'
    Clear-BookshelfData ([Environment]::GetFolderPath('ApplicationData'))
}
