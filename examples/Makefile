# This is a normal Make "check" target. Only the installed wrapper can
# demonstrate the local route here. Do not bootstrap or enable it in this test.
.PHONY: check
check:
	@if [ "$$AK_AUTO_ACTIVE" = 1 ]; then \
		echo "AgentKernel active (local)"; \
	elif [ "$$AK_ACTIVE" = 1 ]; then \
		echo "AgentKernel active (pool)"; \
	else \
		echo "AgentKernel inactive for this command."; \
		if [ "$$AK_AUTO" = 0 ]; then \
			echo "AK_AUTO=0 bypassed the queue."; \
		elif [ -z "$$CODEX_THREAD_ID$$CODEX_SESSION_ID$$CLAUDE_CODE_SESSION_ID$$CLAUDECODE" ]; then \
			echo "Run this check inside Codex or Claude Code, not a regular terminal."; \
		else \
			echo "Check ./bin/ak auto status, restart the client and make sure make is on its PATH."; \
		fi; \
		exit 1; \
	fi
