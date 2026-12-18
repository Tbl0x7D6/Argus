# Non-interactive sshd commonly omits nvm and user npm bins. Do not source
# shell profiles, run npm, or launch a daemon. Arguments are already quoted.
cli=$1
shift
nvm=${NVM_DIR:-"$HOME/.nvm"}
case "$nvm" in /*) ;; *) nvm=$HOME/.nvm ;; esac
if [ -z "$cli" ]; then
    packages=${CODEX_HOME:-"$HOME/.codex"}/packages
    PATH="$PATH:$packages/app-server-daemon/current/bin:$packages/standalone/current/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
    export PATH
    cli=$(command -v codex 2>/dev/null) || cli=
    case "$cli" in /*) ;; *) cli= ;; esac
    if [ -z "$cli" ]; then
        prefix=${NPM_CONFIG_PREFIX:-${npm_config_prefix:-"$HOME/.npm-global"}}
        for dir in "$prefix/bin" "$HOME/.npm-global/bin" "$HOME/.npm/bin" \
            "$HOME/.local/share/npm/bin" "$HOME/.volta/bin" "${NVM_BIN:-}" "$nvm/current/bin"; do
            case "$dir" in /*) ;; *) continue ;; esac
            if [ -f "$dir/codex" ] && [ -x "$dir/codex" ]; then
                cli=$dir/codex
                break
            fi
        done
    fi
    if [ -z "$cli" ] && [ -d "$nvm/versions/node" ]; then
        # A numeric default may be a major, a minor, or a full version.
        # Otherwise use the newest installed Node that actually has Codex.
        preferred=
        if [ -f "$nvm/alias/default" ]; then
            IFS= read -r preferred < "$nvm/alias/default" || :
            preferred=${preferred#v}
        fi
        nvm_candidates() {
            for dir in "$nvm"/versions/node/v*/bin; do
                [ -f "$dir/node" ] && [ -x "$dir/node" ] || continue
                [ -f "$dir/codex" ] && [ -x "$dir/codex" ] || continue
                v=${dir%/bin}
                v=${v##*/v}
                case "$v" in ''|*[!0-9.]*) continue ;; esac
                case "$v." in "$preferred."*) rank=1 ;; *) rank=0 ;; esac
                printf '%s.%s\n' "$rank" "$v"
            done
        }
        version=$(nvm_candidates | LC_ALL=C sort -t. -k1,1nr -k2,2nr -k3,3nr -k4,4nr | head -n 1)
        if [ -n "$version" ]; then
            cli=$nvm/versions/node/v${version#*.}/bin/codex
        fi
    fi
    if [ -z "$cli" ]; then
        printf 'ARGUS_CODEX_MISSING\n'
        exit 127
    fi
fi
if [ ! -f "$cli" ] || [ ! -x "$cli" ]; then
    printf 'ARGUS_CODEX_PATH\n'
    exit 126
fi
# An npm entry uses /usr/bin/env node. Even an explicit absolute CLI path
# must prefer its sibling node over an older system runtime.
dir=${cli%/*}
if [ -f "$dir/node" ] && [ -x "$dir/node" ]; then
    export PATH="$dir:$PATH"
fi
printf 'ARGUS_CODEX_READY\n'
exec "$cli" app-server proxy "$@"
