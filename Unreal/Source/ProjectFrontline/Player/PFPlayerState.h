// PROJECT FRONTLINE - replicated per-player scoreboard state.

#pragma once

#include "CoreMinimal.h"
#include "GameFramework/PlayerState.h"
#include "Core/PFTypes.h"
#include "PFPlayerState.generated.h"

UCLASS()
class PROJECTFRONTLINE_API APFPlayerState : public APlayerState
{
	GENERATED_BODY()

public:
	APFPlayerState();

	virtual void GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const override;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Frontline")
	EPFTeam Team = EPFTeam::None;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Frontline")
	int32 Kills = 0;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Frontline")
	int32 Deaths = 0;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Frontline")
	FString Callsign;

	UFUNCTION(BlueprintPure, Category = "Frontline")
	EPFTeam GetTeam() const { return Team; }

	UFUNCTION(BlueprintCallable, Category = "Frontline")
	void SetTeam(EPFTeam NewTeam);

	UFUNCTION(BlueprintCallable, Category = "Frontline")
	void AddKill();

	UFUNCTION(BlueprintCallable, Category = "Frontline")
	void AddDeath();

	/** Kills minus deaths, the scoreboard's secondary sort. */
	UFUNCTION(BlueprintPure, Category = "Frontline")
	int32 GetScore() const { return Kills; }
};
