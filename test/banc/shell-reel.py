# Lance une commande dans un vrai terminal (pty), comme OpenSSH : Ctrl-U, Ctrl-C… y agissent vraiment.
import os, pty, sys
sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))
