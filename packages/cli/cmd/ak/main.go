// Command ak coordinates foreground development commands on one local host.
package main

import (
	"os"

	"agentkernel/packages/cli/internal/cli"
)

var version = "dev"

func main() {
	os.Exit(cli.Main(os.Args[1:], version))
}
